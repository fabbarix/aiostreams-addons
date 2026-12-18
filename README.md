# aiostreams-addons

Stremio addons we host ourselves next to [AIOStreams](https://github.com/Viren070/AIOStreams):
our builds of third-party addons and a few of our own, one directory and one container image
each. They are meant to run behind one host name, each under its own path (`https://<host>/<path>/manifest.json`), with
AIOStreams as their main client.

| Addon | Image | Upstream |
|---|---|---|
| [TMDB Collections](addons/tmdb-collections/) | `ghcr.io/fabbarix/aiostreams-addons/tmdb-collections` | [youchi1/tmdb-collections](https://github.com/youchi1/tmdb-collections) |
| [Italian Catalogs](addons/italian-catalogs/) | `ghcr.io/fabbarix/aiostreams-addons/italian-catalogs` | none - written here |

## Layout

```
addons/<name>/
  addon.json      name, title, description, our image version; upstream repository + commit if it has one
  Dockerfile      build context = addons/<name>/
  smoke-test.sh   optional: ./smoke-test.sh <image>, run by CI before publishing
  README.md       what it does (or what we changed) and how to configure it
  src/            the addon (a third-party one: first commit = unmodified upstream, then our changes)
```

## Releases

CI (`.github/workflows/build.yml`) builds and smoke-tests every addon on each push and pull
request. On `main` it publishes `ghcr.io/fabbarix/aiostreams-addons/<name>:<version>` when that
version is not in the registry yet. A published version is never overwritten - **to release a
change, raise `version` in `addon.json`** (x.y.z, our own numbering; the upstream version is in
`upstream.version`). The run's summary shows the image digest to pin in the deployment.

## Adding an addon

A third-party addon (one of our own: the same from step 2 on - path prefix, probe endpoint, no
telemetry, tests in the smoke test):

1. `addons/<name>/src/`: import the upstream source unmodified as its own commit
   (`git archive <commit> | tar -x -C addons/<name>/src`), naming repository and commit in the message.
2. Make it servable under a path prefix (a `BASE_PATH`-style setting: routes, pages, assets and
   install links), give it a probe endpoint, drop telemetry. Keep the changes small and list
   them in `addons/<name>/README.md`.
3. Add `addon.json`, a `Dockerfile` (pinned base image, non-root, writes only to declared
   paths) and a `smoke-test.sh`; add the row to the table above.
4. Push. Deploy the published image (pinned by digest) and add its path to the front proxy
   and the index page of the deployment.

## License

Our files are MIT licensed (see `LICENSE`). Each `addons/<name>/src/` keeps the license of its
upstream project, named in the addon's README.
