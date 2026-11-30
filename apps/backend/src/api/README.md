This is the description of how the build system work. We call the "client" the uploader,
usually the CLI.The build API is separated in two phases:

## 1. Create — POST /builds

The client sends the screenshots keys (sha256) and the commit.
The server creates the build along signed S3 URLs to upload the screenshots.

## _Client requirement_

Client must upload the screenshots using the signed URLs it got from the server before starting step 2. Clients send `screenshots` with `key` and `contentType` and receive `postUrl` with its `fields`, a policy S3 checks the upload against (size, content type and the SHA-256 the key declares).

Clients older than `@argos-ci/core` 6.1.0 send `screenshotKeys` and receive `putUrl`. S3 checks nothing on a PUT, so it lands in an upload of the build in the public files bucket (`uploads/builds/<buildId>/<key>`), which step 2 checks before publishing it. The path is deprecated: the response carries a `Deprecation` header, and every request is logged as "Legacy upload requested" with its project, account and `argosSdk`, to count the clients still on it.

## 2. Update / Finalize — PUT /builds/:buildId

The client sends the `screenshots` (`key` and `name`).
The server records a file only once storage holds bytes whose SHA-256 is its key: a POST that S3 checked on the way in, or a legacy PUT that S3 hashes while copying it out of the build's upload. A missing or mismatched file answers 400. A `final` request marks the build as complete.

## Parallel mode

The parallel mode is used when the client wants to upload the screenshots in several times.
To activate the parallel mode, the client must send the `parallel` parameter with a value of `true`.
It works with two required parameters:

- `parallelTotal`: the total number of upload batches (usually the number of parallel workers)
- `parallelNonce`: the nonce of the current upload batch
