# tidyx

tidyx tidies a folder: it moves the files in it into subfolders by type, by month or by size,
and it can put everything back.

## Install

```sh
npm install -g tidyx
```

Needs Node 20 or later. Works on macOS, Linux and Windows.

## Use

```sh
tidyx sort ~/Downloads --by type     # images/, documents/, audio/, video/, archives/, other/
tidyx sort ~/Photos --by month       # 2025-11/, 2025-12/, …
tidyx sort ~/Desktop --by size       # small/ (under 1 MB), medium/ (under 100 MB), large/
tidyx undo ~/Downloads               # put every file back where it was
```

`--dry-run` prints what would move and moves nothing. Hidden files and folders stay where they
are.

Each sort writes `.tidyx-undo.json` in the folder, which `tidyx undo` reads. A second sort
replaces it, so only the last sort can be undone.

## Licence

MIT
