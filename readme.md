<div align="center">

<img src="https://i.ibb.co/ccPLbTxM/icon.png" width="100" alt="MiniMap logo">

# MiniMap for Acode

![Version](https://img.shields.io/github/v/release/NanduBit/Acode-Plugin-MiniMap?style=flat)
![License](https://img.shields.io/github/license/NanduBit/Acode-Plugin-MiniMap?style=flat)
[![Built with Acode](https://img.shields.io/badge/Built_with-Acode-orange?style=flat)](https://acode.app)
[![Build with OpenCode](https://img.shields.io/badge/Build_with-OpenCode-black?style=flat)](https://opencode.ai)

**A code minimap for the Acode editor, showing a scaled-down preview of the file you're editing.**

[Screenshots](#screenshots) • [Features](#features) • [Requirements](#requirements) • [Installation](#installation) • [Settings](#settings) • [Contributing](#contributing)

<img alt="View Count" src="https://count.getloli.com/@git-acode-minimap-nandubit?theme=booru-lewd&padding=5&offset=0&align=top&scale=1&pixelated=1&darkmode=auto" width="40%">

</div>

## Screenshots

<details>
<summary>📸 View Screenshots</summary>

<br>

<div align="center">

<img src="https://i.ibb.co/dwVH78Nm/Screenshot-20261223-163450-Acode.jpg" width="85%" alt="MiniMap Screenshot 1">

<br><br>

<img src="https://i.ibb.co/W4wZtdT2/Screenshot-20261223-163435-Acode.jpg" width="85%" alt="MiniMap Screenshot 2">

<br><br>

<img src="https://i.ibb.co/CxRv5QW/Screenshot-20261223-163416-Acode.jpg" width="85%" alt="MiniMap Screenshot 3">

<br><br>

<img src="https://i.ibb.co/S4JQSvRz/Screenshot-20261223-163404-Acode.jpg" width="85%" alt="MiniMap Screenshot 4">

<br><br>

<img src="https://i.ibb.co/C3QJPB28/Screenshot-20261223-163334-Acode.jpg" width="85%" alt="MiniMap Screenshot 5">

<br><br>

<img src="https://i.ibb.co/Z601pPBn/Screenshot-20261223-163314-Acode.jpg" width="85%" alt="MiniMap Screenshot 6">

<br><br>

<img src="https://i.ibb.co/4ZTggCTR/Screenshot-20261223-163246-Acode.jpg" width="85%" alt="MiniMap Screenshot 7">

</div>

</details>

## Features

- **Minimap preview** of the active file, shown as an overlay in the top-right corner by default
- **Tap and drag** on the minimap to scroll the editor
- **Four corner positions** to place the minimap
- **Two render styles:** simplified blocks or actual tiny code text
- **Works with Acode's editors**, including both Ace and CodeMirror
- **Theme-aware colors** learned from the editor's syntax highlighting
- **Reattaches automatically** when Acode's editor changes, with retry logic

## Requirements

- Acode app version code 290 or newer (`minVersionCode` in `plugin.json`)

## Installation

1. Get the `plugin.zip` file for MiniMap
2. Open **Settings** in Acode
3. Select **Plugins**
4. Choose install from local file or source
5. Select the `plugin.zip` file
6. Restart Acode

## Settings

All settings are under the MiniMap plugin in Acode's plugin settings.

| Setting | Key | Options | Default | Description |
| --- | --- | --- | --- | --- |
| Minimap position | `position` | Top right (`top-right`), Bottom right (`bottom-right`), Top left (`top-left`), Bottom left (`bottom-left`) | Top right | Choose where the minimap appears in the editor. |
| Minimap style | `renderMode` | Simplified blocks (`blocks`), Actual code (tiny) (`text`) | Simplified blocks | Show simplified blocks or actual tiny code text. |
| Horizontal offset (px) | `offsetX` | 0 to 200 | 15 | Move the minimap left or right from the selected corner. |
| Vertical offset (px) | `offsetY` | 0 to 200 | 0 | Move the minimap up or down from the selected corner. |
| Minimap size (%) | `size` | 50 to 200 | 100 | Scale the minimap size. |
| Show minimap | `visibilityMode` | Always visible (`always`), Toggle with side button (`button`) | Always visible | Always show the minimap, or toggle it with the side button. |
| Smart theme colour detection | `smartThemeDetection` | On (`true`), Off (`false`) | On | Predict colours for unknown syntax elements based on known theme colours. When enabled, the minimap learns colours from visible tokens and applies them to similar elements. |

## Changelog

See [changelogs.md](changelogs.md) for the full release history.

## Contributing

Contributions are welcome. Feel free to open a pull request!

## License

This project is licensed under the MIT License. See the [`LICENSE`](LICENSE) file.

## Support

- **Email:** nandufrlol@gmail.com

- Maintained by [@NanduBit](https://github.com/NanduBit)

---

<div align="center">

_Happy coding ✨_

</div>