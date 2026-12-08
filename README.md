# Sound archive site

Generated from `/home/pip/spl/artifacts/soundcloud-archive/archive.db`.

- `/` — both artists, newest tracks
- `<account>/` — artist page
- `<account>/t/<id>.html` — track page with waveform and comments
- `<account>/p/<id>.html` — playlist page
- `media/` — relative symlinks into `../audio` and `../artwork` (no duplicate bytes)
- `data/archive.json` — machine-readable index

Serve locally:

    cd /home/pip/spl/artifacts/soundcloud-archive/site && python3 -m http.server 8088

To make a deployable copy that dereferences the symlinks:

    rsync -aL site/ /path/to/webroot/
