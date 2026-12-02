# Built from infra/lambda, so the poster shares the image Lambda's sources.
#
# Debian rather than an AWS Lambda base image: those (Amazon Linux) package no
# ffmpeg, and a static build would be a third-party download.
FROM public.ecr.aws/docker/library/node:24-bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /function

# Versions come from infra's lockfile (see files-stack.ts).
ARG SHARP_VERSION
ARG AWS_SDK_VERSION
ARG ZOD_VERSION
RUN echo '{"type":"module"}' > package.json \
  && npm install --omit=dev --no-audit --no-fund \
    "sharp@${SHARP_VERSION}" \
    "@aws-sdk/client-s3@${AWS_SDK_VERSION}" \
    "@aws-sdk/s3-request-presigner@${AWS_SDK_VERSION}" \
    "zod@${ZOD_VERSION}"

COPY files-origin.ts files-transform.ts ./
COPY poster/index.ts poster/runtime.ts ./poster/

# Node runs TypeScript by stripping its types.
ENTRYPOINT ["node", "poster/runtime.ts"]
