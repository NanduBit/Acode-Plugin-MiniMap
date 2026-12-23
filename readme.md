# MiniMap for Acode

Acode editor plugin that shows a minimap preview of the current file, similar to VS Code's minimap.

## Features

- Minimap preview for the active editor file (base scaffold).

## Development

Install dependencies:

```bash
npm install
```

Build the plugin:

```bash
npm run build
```

This compiles TypeScript, bundles assets into `dist/`, and packages `plugin.zip`.

Development watch/serve mode:

```bash
npm run dev
```

Clean build artifacts:

```bash
npm run clean
```

## Project Structure

```text
.
├── dist/                 # Build output (generated)
├── scripts/              # Helper scripts
├── src/                  # Plugin source code
│   ├── main.ts           # Plugin entry point
│   └── styles.scss       # Plugin styles
├── typings/              # Local type declarations
├── esbuild.config.mjs    # Build configuration
├── pack-zip.js           # Plugin packaging script
├── plugin.json           # Acode plugin manifest
├── tsconfig.json         # TypeScript configuration
└── package.json
```

## Installation (Acode)

1. Open **Settings**.
2. Select **Plugins**.
3. Choose install from local file/source as needed.
4. Install the generated `plugin.zip`.

## License

MIT
