# ZAP hooks for scripts/dast-scan.sh:
# https://www.zaproxy.org/docs/docker/scan-hooks/
import json
import os

SCAN = os.environ["SCAN_NAME"]

# Logging out revokes the session the scan signs in with, and every request
# after that sees the login page.
LOGOUT = r".*/auth/logout.*"

APP = r"https://app\.argos-ci\.com"
API = r"https://api\.argos-ci\.com"
# What CI calls takes a project API key instead of a personal one.
CI_PATH = r"/v2/(baseline|builds|deployments|project|test-reports|test-runs)([/?].*)?"
OAUTH_LOGIN = APP + r"/(%2e/)?auth/(github|gitlab|google)/login(\?.*)?"
FALSE_POSITIVE = "-1"

# Alerts checked and found false, by rule and URL. ZAP keeps them in its
# reports with "False Positive" as their confidence and without their
# instances, and summary.txt counts them apart. The same rule on another URL
# still counts.
FALSE_POSITIVES = [
    # Source Code Disclosure - File Inclusion: the rule compares the responses
    # to two parameter values. GraphQL answers each invalid value with its own
    # validation error, and the OAuth login redirects with a state that embeds
    # a random nonce.
    ("43", APP + r"/graphql(/.*)?"),
    ("43", OAUTH_LOGIN),
    # Bypassing 403: the 403 is the identity provider's, after our redirect.
    ("40038", OAUTH_LOGIN),
    # Proxy Disclosure: Caddy, which stands in for the load balancer.
    ("40025", r"https://(app|api)\.argos-ci\.com.*"),
    # Strict-Transport-Security: the answer that opens the WebSocket.
    ("10035", APP + r"/graphql"),
]


def zap_started(zap, target):
    zap.spider.exclude_from_scan(LOGOUT)
    zap.ascan.exclude_from_scan(LOGOUT)
    for rule, url in FALSE_POSITIVES:
        zap.alertFilter.add_global_alert_filter(
            rule, FALSE_POSITIVE, url=url, urlisregex="true", enabled="true"
        )
    # Cookie No HttpOnly Flag: the app's scripts read this one.
    zap.alertFilter.add_global_alert_filter(
        "10010", FALSE_POSITIVE, parameter="argos_logged_in", enabled="true"
    )
    # Apollo Client adds its name and version to each operation, and the API
    # reads neither: a rule that compares two answers takes another request's
    # write for its own doing. The GraphQL scan attacks the variables called
    # `name`, on other URLs.
    for name in ["name", "version"]:
        zap.ascan.add_excluded_param(name, url="https://app.argos-ci.com/graphql")
    set_header(zap, APP + "/.*", "Cookie", "argos_session=" + os.environ["SESSION"])
    # The app sends this header with every GraphQL request, and the API requires
    # it on a cookie-authenticated one (middlewares/csrf.ts).
    set_header(zap, APP + "/.*", "X-Argos-CSRF", "1")
    set_header(
        zap, API + CI_PATH, "Authorization", "Bearer " + os.environ["PROJECT_API_KEY"]
    )
    set_header(
        zap,
        API + f"(?!{CI_PATH}$).*",
        "Authorization",
        "Bearer " + os.environ["API_KEY"],
    )
    if SCAN == "web":
        # The session cookie above is added to the requests, where the app's
        # scripts cannot see it. They read this one to tell who is signed in,
        # and show the login page without it.
        set_header(
            zap,
            APP + "/(?!auth/).*",
            "Set-Cookie",
            "argos_logged_in=1; Path=/; Secure; SameSite=Lax",
            message="RESP",
        )


def set_header(zap, url, name, value, message="REQ"):
    zap.replacer.add_rule(
        description=f"{name} on {url}",
        enabled="true",
        matchtype=message + "_HEADER",
        matchregex="false",
        matchstring=name,
        replacement=value,
        url=url,
    )


def zap_client_spider(zap, target, max_time):
    # The home page leads to the user's own account, which has no project.
    return zap, target + os.environ["TEAM"], max_time


def zap_active_scan(zap, target, policy):
    """Counts the requests the app answers before the attack, and lists the
    others."""
    answered = {}
    start = 0
    while page := zap.core.messages(start=start, count=200):
        start += len(page)
        for message in page:
            name = name_request(message)
            if name:
                answered[name] = answered.get(name, False) or is_answered(message)
    refused = sorted(name for name, ok in answered.items() if not ok)
    with open(f"/zap/wrk/{SCAN}-coverage.txt", "w") as file:
        print(
            f"{len(answered) - len(refused)} of {len(answered)} requests answered",
            *refused,
            sep="\n",
            file=file,
        )


def name_request(message):
    method, url = message["requestHeader"].split(" ", 2)[:2]
    # ZAP also lists the folders of the site, which it never requested.
    if get_status(message) == "0":
        return None
    if SCAN != "web":
        return f"{method} {url}"
    # The pages all answer with the same HTML: what they query tells them apart.
    if method != "POST" or url != "https://app.argos-ci.com/graphql":
        return None
    try:
        return json.loads(message["requestBody"]).get("operationName")
    except (ValueError, AttributeError):
        # A request ZAP made up.
        return None


def get_status(message):
    return message["responseHeader"].split()[1]


def is_answered(message):
    if not get_status(message).startswith("2"):
        return False
    if SCAN == "rest":
        return True
    # An error deeper in the response is a field kept from the user: the
    # operation ran.
    errors = json.loads(message["responseBody"]).get("errors", [])
    return all(len(error.get("path", [])) > 1 for error in errors)
