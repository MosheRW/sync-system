#!/usr/bin/env bash
# Every image the release flow runs, pinned by tag and digest (ADR 0037).
# release.sh sources this file, so it holds nothing but comments, the pin
# lines and one readonly line. The Node image bump reads NODE_IMAGE with sed
# (RELEASING.md, Before you start). Bump one pin per reviewed PR.
NODE_IMAGE='node:24@sha256:9d266751ca3d7fdbe651c878ffd5ad0a42fed49a18c283509267c97f025b7496'
REDIS_IMAGE='redis:7.2.17-alpine@sha256:2f66de68111e64c3927859f158f8e666066dae2b97d9f82770a6f37a5aa1c335'
GITLEAKS_IMAGE='zricethezav/gitleaks:v8.24.0@sha256:2bcceac45179b3a91bff11a824d0fb952585b429e54fc928728b1d4d5c3e5176'
BUILDKIT_IMAGE='moby/buildkit:v0.35.1@sha256:baf6138eb8c37644800c7c913fba051e840ebb9ba13eaf92d92ef9a1712d0b4c'
readonly NODE_IMAGE REDIS_IMAGE GITLEAKS_IMAGE BUILDKIT_IMAGE
