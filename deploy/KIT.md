# Ownvero Chat 1.0.0-rc.2 · private evaluation kit

The kit includes Linux AMD64 images, source, the SHA-256 manifest, inventories and synthetic verification evidence. Use a private test machine with Docker, Compose v2, OpenSSL and port 3080 available. Verify the archive against the separately supplied PACKAGES.sha256 entry before extracting. Loading replaces any existing images with the two RC2 tags.

## Try the local demo without a sign-in

From the extracted folder run the following.

```sh
sha256sum -c SHA256SUMS
docker load -i ownvero-linux-amd64-images.tar.gz
cd ownvero
sh deploy/demo.sh start
```

Open **http://localhost:3080** on that computer. Start in **Growth → Creator → Comment to DM**. Switch businesses in **Demo data**. Stop with `sh deploy/demo.sh stop`. Local users can edit this synthetic workspace. Do not enter real data, add credentials or publish it. The demo saves its keys and volume separately from the previous candidate.

Open [START-HERE.html](ownvero/START-HERE.html) or [the testing guide](ownvero/INTERNAL-TESTING-GUIDE.md) for more tasks. See [the release decision](ownvero/RELEASE-STATUS.md) before any further use. Live Instagram and commercial acceptance are blocked. Use an entirely separate installation for protected testing.

BUILD.txt identifies the commits and images. The audit folder contains SBOMs, notices and scan reports. The measurements folder contains local observations. Screen captures under preview use synthetic data after browser tests. They do not represent business results.

For a source build, see [the root guide](ownvero/README.md). To reproduce the package bytes from the exact reviewed inputs, use the indicated source commit in a Git checkout on Linux and run `bash deploy/package-internal.sh /absolute/path/to/extracted-kit /absolute/path/to/new-output`. The script needs Node, Git, GNU tar, gzip and coreutils. It expects the original scanned image archive and audit and preview artefacts. An independent image rebuild can have a different digest.
