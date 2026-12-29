# Parts made by others / 用到的别人的东西

JaJa itself is licensed under [GPL-3.0](LICENSE). These parts keep their own licences and are passed on unchanged.

| Part | What for | Licence | Where |
|---|---|---|---|
| [U2-Net](https://github.com/xuebinqin/U-2-Net) (small model `u2netp.onnx`) | cuts the animal out of a photo | Apache-2.0 | `pet/model/`, full text in [`LICENSES.txt`](pet/model/LICENSES.txt) |
| [ONNX Runtime Web](https://github.com/microsoft/onnxruntime) 1.31.1 | runs that model in your browser | MIT | `pet/model/`, full text in [`LICENSES.txt`](pet/model/LICENSES.txt) |
| [Node.js](https://nodejs.org) | runs JaJa; only in the download, not in this repository | MIT and others | full text in [`setup/node-license/`](setup/node-license) and next to `node.exe` in the download |

All pictures of the pets are drawn by the code in `pet/art.mjs`.

JaJa is not connected with Anthropic, OpenAI, npm or any other maker of the tools it cleans up after. Their names are used only to say whose leftovers they are.
