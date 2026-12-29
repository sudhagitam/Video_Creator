# Local Piper voice

The default voice is `en_US-joe-medium`, downloaded with `npm run voice:download`.
The model card identifies the voice dataset as CC0 and its rdh base as CC0:
https://huggingface.co/rhasspy/piper-voices/blob/main/en/en_US/joe/medium/MODEL_CARD

The Piper voices repository is MIT licensed. The ONNX model and adjacent JSON
configuration are downloaded into this directory for offline CPU inference.
Model weights are ignored by Git; verify the model and dataset licenses for your
intended use and provide attribution where required.

## Approved Telugu voice

`te_IN-google-medium` uses a medium-quality Telugu model with 39 speakers.
Download once with `npm run voice:download-telugu`.

- Dataset license: Creative Commons Attribution-ShareAlike 4.0 International (CC BY-SA 4.0)
- Model card: https://huggingface.co/rhasspy/piper-voices/blob/main/te/te_IN/google/medium/MODEL_CARD
- Dataset: https://openslr.org/66/
- ONNX size: 76,829,619 bytes (73.27 MiB)
- Config size: 6,981 bytes
- Hardware: CPU-only Piper/ONNX Runtime; no GPU or hosted service required
- Commercial use: permitted under CC BY-SA 4.0 with attribution and ShareAlike obligations; retain attribution and license information
