# Local Piper voice

The default voice is `en_US-joe-medium`, downloaded with `npm run voice:download`.
The model card identifies the voice dataset as CC0 and its rdh base as CC0:
https://huggingface.co/rhasspy/piper-voices/blob/main/en/en_US/joe/medium/MODEL_CARD

The Piper voices repository is MIT licensed. The ONNX model and adjacent JSON
configuration are downloaded into this directory for offline CPU inference.
Model weights are ignored by Git; verify the model and dataset licenses for your
intended use and provide attribution where required.
