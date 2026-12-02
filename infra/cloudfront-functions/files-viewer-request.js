import cf from "cloudfront";

// CloudFront's JavaScript runtime 2.0, not Node: the tests here run on Node, so
// they don't prove it parses. `await` only stands alone (`x = await f()`);
// inside arguments or expressions it is a SyntaxError at the edge.

// Replaced at synth with the URL prefixes that read a bucket of their own, e.g.
// ["development", "test"]. Any other path reads the root bucket.
var PREFIXES = "__PREFIXES__";

var kvs = cf.kvs();

var POSTER_SUFFIX = "/ik-thumbnail.jpg";
var VIDEO_EXTENSIONS = ["mp4", "webm", "mov"];

// An origin group fails over on these only, so a throttled Lambda's 429 shows
// as an error rather than falling back.
var FAILOVER_STATUS_CODES = [500, 502, 503, 504];

// The subset of ImageKit's `tr` syntax Argos emits, which published URLs carry
// forever. Anything else is answered by ImageKit while it is still an origin.
var OPS = {
  w: { type: "int", min: 1, max: 10000 },
  h: { type: "int", min: 1, max: 10000 },
  dpr: { type: "number", min: 0.1, max: 5 },
  q: { type: "int", min: 1, max: 100 },
  so: { type: "number", min: 0, max: 86400 },
  c: { type: "enum", values: ["at_max", "maintain_ratio"] },
  fo: { type: "enum", values: ["top", "bottom", "left", "right", "center"] },
  f: { type: "enum", values: ["avif", "webp", "png", "jpg", "jpeg"] },
  orig: { type: "enum", values: ["true"] },
};

var ORDER = ["orig", "w", "h", "c", "fo", "dpr", "so", "f", "q"];

async function handler(event) {
  var request = event.request;
  var settings = await readSettings();
  var plan = planRequest(
    {
      uri: request.uri,
      tr: readValue(request.querystring.tr),
      accept: readValue(request.headers.accept),
      force: readValue(request.headers["x-argos-force-route"]),
    },
    settings,
  );

  if (plan.status) {
    return { statusCode: plan.status, statusDescription: "Bad Request" };
  }

  request.uri = plan.uri;
  request.querystring = plan.tr ? { tr: { value: plan.tr } } : {};
  request.headers.accept = { value: plan.accept };
  request.headers["x-argos-route"] = { value: plan.route };
  delete request.headers["x-argos-transform"];
  if (plan.transform) {
    request.headers["x-argos-transform"] = { value: plan.transform };
  }

  if (plan.failover) {
    cf.createRequestOriginGroup({
      originIds: [{ originId: plan.originId }, { originId: "imagekit" }],
      failoverCriteria: { statusCodes: FAILOVER_STATUS_CODES },
    });
  } else {
    cf.selectRequestOriginById(plan.originId);
  }

  return request;
}

async function readSettings() {
  var settings = {};
  try {
    settings = await kvs.get("settings", { format: "json" });
  } catch (error) {
    // Missing settings: everything stays on ImageKit.
  }
  return {
    routes: settings.routes || {},
    fallback: settings.fallback !== false,
  };
}

function readValue(entry) {
  return entry ? entry.value : "";
}

/**
 * Decide where a request goes. `route`, sent as `x-argos-route`, is part of
 * the cache key, so moving a kind of request between ImageKit and AWS never
 * serves what the other side cached.
 */
function planRequest(input, settings) {
  var plan = planOrigin(input, settings);
  if (!plan.status) {
    plan.route = plan.kind + ":" + plan.originId;
  }
  return plan;
}

function planOrigin(input, settings) {
  var transformations = parseTransformations(input.tr);
  var source = splitPrefix(input.uri);
  var kind =
    transformations === null
      ? "unsupported"
      : classify(
          transformations,
          source.path,
          input.uri.endsWith(POSTER_SUFFIX),
        );
  var webp = input.accept.indexOf("image/webp") !== -1;

  if (kind === "unsupported") {
    if (!settings.fallback) {
      return { status: 400 };
    }
    return {
      kind: kind,
      originId: "imagekit",
      uri: input.uri,
      tr: input.tr,
      accept: webp ? "image/webp" : "*/*",
    };
  }

  if (kind === "orig") {
    transformations = { orig: "true" };
  }

  // What the bytes depend on besides the URL: automatic format conversion
  // answers WebP to a viewer that takes it, like ImageKit does.
  var acceptDependent =
    kind === "auto" ||
    (kind === "transform" && transformations.f === undefined);
  var accept = acceptDependent && webp ? "image/webp" : "*/*";
  var tr = stringifyTransformations(transformations);

  if (!routesToAws(input, settings.routes[kind])) {
    return {
      kind: kind,
      originId: "imagekit",
      uri: input.uri,
      tr: tr,
      accept: accept,
    };
  }

  var originId = getAwsOriginId(kind, accept);

  if (originId === "s3") {
    return {
      kind: kind,
      originId: "s3-" + (source.prefix || "root"),
      uri: source.path,
      tr: "",
      accept: "*/*",
    };
  }

  return {
    kind: kind,
    originId: originId,
    uri: input.uri,
    tr: tr,
    accept: accept,
    transform: JSON.stringify(
      Object.assign({ webp: accept === "image/webp" }, transformations),
    ),
    failover: settings.fallback,
  };
}

function classify(transformations, path, isPoster) {
  var video = isVideo(path);
  if (isPoster) {
    var f = transformations.f;
    if (
      transformations.orig !== undefined ||
      (f !== undefined && f !== "jpg")
    ) {
      return "unsupported";
    }
    return "poster";
  }
  if (transformations.so !== undefined) {
    return "unsupported";
  }
  if (transformations.orig !== undefined) {
    return "orig";
  }
  if (Object.keys(transformations).length === 0) {
    return video ? "video" : "auto";
  }
  return video ? "unsupported" : "transform";
}

function getAwsOriginId(kind, accept) {
  if (kind === "orig" || kind === "video") {
    return "s3";
  }
  if (kind === "auto") {
    // Without WebP there is nothing to convert to: the original is the answer.
    return accept === "image/webp" ? "image" : "s3";
  }
  return kind === "poster" ? "poster" : "image";
}

function routesToAws(input, percent) {
  if (input.force === "aws" || input.force === "imagekit") {
    return input.force === "aws";
  }
  if (!percent) {
    return false;
  }
  return percent >= 100 || hashPercent(input.uri) < percent;
}

/** A stable 0-99 bucket per URL path, so a canary always picks the same files. */
function hashPercent(value) {
  var hash = 0;
  for (var i = 0; i < value.length; i++) {
    hash = (hash * 31 + value.charCodeAt(i)) % 1000003;
  }
  return hash % 100;
}

function parseTransformations(tr) {
  var result = {};
  if (!tr) {
    return result;
  }
  var parts = tr.split(",");
  for (var i = 0; i < parts.length; i++) {
    var part = parts[i];
    var dash = part.indexOf("-");
    if (dash < 1) {
      return null;
    }
    var name = part.slice(0, dash);
    if (!Object.prototype.hasOwnProperty.call(OPS, name)) {
      return null;
    }
    var value = parseValue(OPS[name], part.slice(dash + 1));
    if (value === null) {
      return null;
    }
    result[name] = value;
  }
  if (result.f === "jpeg") {
    result.f = "jpg";
  }
  return result;
}

function parseValue(spec, raw) {
  if (spec.type === "enum") {
    return spec.values.indexOf(raw) === -1 ? null : raw;
  }
  var pattern = spec.type === "int" ? /^\d+$/ : /^\d+(\.\d+)?$/;
  if (!pattern.test(raw)) {
    return null;
  }
  var number = Number(raw);
  return number < spec.min || number > spec.max ? null : number;
}

function stringifyTransformations(transformations) {
  var parts = [];
  for (var i = 0; i < ORDER.length; i++) {
    var name = ORDER[i];
    if (transformations[name] !== undefined) {
      parts.push(name + "-" + transformations[name]);
    }
  }
  return parts.join(",");
}

function splitPrefix(uri) {
  var slash = uri.indexOf("/", 1);
  if (slash !== -1 && PREFIXES.indexOf(uri.slice(1, slash)) !== -1) {
    return { prefix: uri.slice(1, slash), path: uri.slice(slash) };
  }
  return { prefix: "", path: uri };
}

function isVideo(path) {
  var dot = path.lastIndexOf(".");
  if (dot === -1 || dot < path.lastIndexOf("/")) {
    return false;
  }
  return VIDEO_EXTENSIONS.indexOf(path.slice(dot + 1).toLowerCase()) !== -1;
}
