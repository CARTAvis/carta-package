---
name: publish-docker
description: Publish a new CARTA release Docker image (cartavis/carta:X.Y.Z, multi-arch amd64+arm64) to Docker Hub from docker/Dockerfile, test it, and move the `latest` and `beta` tags. Use when asked to publish, release or push a CARTA Docker image for a version.
---

# Publish the CARTA Docker image

Argument: the release version, e.g. `6.0.1`. Below, `VER` stands for it.

The image is built from `docker/Dockerfile`, which installs `carta` from the
`ppa:cartavis-team/carta` PPA on Ubuntu 24.04 (noble). So the image can only be
built after the Debian package for `VER` is published there.

## 1. Check the Launchpad PPA has VER for noble (amd64 + arm64)

```bash
curl -s "https://api.launchpad.net/1.0/~cartavis-team/+archive/ubuntu/carta?ws.op=getPublishedBinaries&binary_name=carta-backend&status=Published" \
  | python3 -c "import json,sys;[print(e['binary_package_version'],e['distro_arch_series_link'].split('/')[-2:]) for e in json.load(sys.stdin)['entries']]"
```

You need `VER-1~noble1` for both `noble/amd64` and `noble/arm64`. If they're missing, stop: the
packages are still building (see https://launchpad.net/~cartavis-team/+archive/ubuntu/carta).

## 2. Make sure Docker is running and logged in

```bash
docker info >/dev/null 2>&1 || { open -a Docker; until docker info >/dev/null 2>&1; do sleep 3; done; }
echo "https://index.docker.io/v1/" | docker-credential-desktop get | python3 -c "import json,sys;print(json.load(sys.stdin)['Username'])"
```

- If not logged in, have the user run `docker login`. If the keychain is locked, they may first need:
  `security -v unlock-keychain ~/Library/Keychains/login.keychain-db`. The user types their own
  password; never enter it for them.
- The account needs push rights to `cartavis/carta`.
- See the current tags: `curl -s "https://hub.docker.com/v2/repositories/cartavis/carta/tags?page_size=5"`

## 3. Build and push the multi-arch image

Run from `docker/`. **Always pass `--no-cache --pull`.** Without them BuildKit reuses the cached
`apt-get install carta` layer from the previous release and ships the old CARTA.

```bash
cd docker
docker buildx build --no-cache --pull -f Dockerfile --platform linux/amd64,linux/arm64 --push -t cartavis/carta:VER . > build.log 2>&1
```

- The build takes several minutes because amd64 is emulated on Apple Silicon, so run it in the
  background and wait for it to finish.
- Check that the log shows `exit 0` and the `carta-backend ... VER-1~noble1` downloads.
- Confirm the manifest lists linux/amd64 and linux/arm64:
  `docker buildx imagetools inspect cartavis/carta:VER`

## 4. Test the image

Check the version in both architectures:

```bash
for p in linux/arm64 linux/amd64; do
  docker run --rm --pull always --platform $p --entrypoint sh cartavis/carta:VER \
    -c 'dpkg -l carta carta-backend carta-frontend | tail -3; /usr/bin/carta_backend --version'
done
```

Run the documented command and check that the server comes up:

```bash
docker run -d --name carta-test -p 3002:3002 -v $HOME/.carta:/home/cartauser/.carta -v $PWD:/images cartavis/carta:VER
docker logs carta-test   # expect "Version VER" and "CARTA is accessible at http://localhost:3002/?token=..."
curl -s -o /dev/null -w "%{http_code}\n" http://localhost:3002/   # expect 200
```

Give the user the token URL to try the frontend. Remove the container when done:
`docker rm -f carta-test`.

## 5. Move `latest` and `beta` to VER (ask the user first)

This changes what every user pulls by default. Get an explicit yes before running it.

`beta` moves along with `latest`, so that anyone tracking `beta` gets the stable release until
the next beta comes out.

```bash
docker buildx imagetools create --tag cartavis/carta:latest --tag cartavis/carta:beta cartavis/carta:VER
for t in VER latest beta; do docker buildx imagetools inspect cartavis/carta:$t | grep -m1 Digest; done   # all three digests must match
```

This step applies to stable releases only. A beta release (`X.Y.Z-beta.N`) is built from
`docker/Dockerfile-beta` and only moves `beta`, not `latest`.

## 6. Docs

`docker/README.md` is the Docker Hub repository overview
(https://hub.docker.com/repository/docker/cartavis/carta/general). It has no version numbers, so
it usually doesn't change. Update it, and paste it into the Hub overview, only if the run
instructions, base image or paths changed.
