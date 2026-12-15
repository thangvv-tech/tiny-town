# Manual asset drop folder

Sources that need a human (donation dialog, Google Drive folder, login) are listed in
`assets/manifests/pending-assets.json`. Download them yourself from the official page, save the archive here
under the `expectedFile` name from `assets/manifests/sources.json`, set `"enabled": true` for that source, then run:

    pnpm assets:download && pnpm assets:import

The pipeline checksums the file, extracts it safely and records it like any other source.
Archives in this folder are git-ignored.
