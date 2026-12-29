import type { VideoProject } from "@/lib/types";

export const demoProject: VideoProject = {
  id: "demo-airplane-telugu",
  title: "విమానం గాలిలో ఎలా ఎగురుతుంది?",
  topic: "విమానం ఎలా ఎగురుతుంది?",
  language: "te",
  script: [
    "ఒక భారీ విమానం… వేల కిలోల బరువుతో… గాలిలో ఎలా తేలుతుంది? అసలు దాన్ని పైకి ఎత్తేది ఏ శక్తి?",
    "రెక్కల ఆకారం గాలిని రెండు మార్గాలుగా విడదీస్తుంది. కానీ గాలి పైన, కింద ఒకేసారి ఎలా ప్రయాణిస్తుందో అనేది విమానం ఎగరడానికి ఏకైక కారణం కాదు.",
    "ఇంజిన్లు విమానాన్ని ముందుకు నెడతాయి. విమానం ముందుకు కదిలే కొద్దీ, రెక్కలు గాలిని కిందికి మళ్లిస్తాయి. దానికి ప్రతిస్పందనగా రెక్కపైకి బలం పనిచేస్తుంది.",
    "ఒక కాగితాన్ని వేర్వేరు కోణాల్లో పట్టుకుని, దానిపై గాలి ఊదండి. గాలి దిశ మారినప్పుడు కాగితం ఎలా కదులుతుందో గమనించండి. ఇది విమాన రెక్కల గాలి ప్రవాహాన్ని సరళంగా చూపిస్తుంది.",
    "రెక్క ఆకారం, దాడి కోణం, వేగం కలిసి లిఫ్ట్‌ను సృష్టిస్తాయి. రెక్క గాలిని కిందికి మళ్లించడం కూడా లిఫ్ట్‌లో ముఖ్యమైన భాగం.",
    "విమానంపై పనిచేసే నాలుగు బలాలు: లిఫ్ట్ పైకి, బరువు కిందికి, థ్రస్ట్ ముందుకు, డ్రాగ్ వెనక్కి. ఈ బలాల సమతుల్యత విమానం ఎలా కదులుతుందో నిర్ణయిస్తుంది.",
    "తర్వాత విమానం ఎగరడం చూసినప్పుడు, దాని రెక్కలు గాలిని ఎలా మళ్లిస్తున్నాయో గుర్తు చేసుకోండి. ప్రశ్నలు అడిగితే మన చుట్టూ ఉన్న విజ్ఞానం కనిపిస్తుంది!"
  ].join("\n\n"),
  scenes: [
    {
      id: "scene-1",
      section: "hook",
      title: "గాలిలో ఎగిరే భారీ యంత్రం",
      narration: "ఒక భారీ విమానం… వేల కిలోల బరువుతో… గాలిలో ఎలా తేలుతుంది? అసలు దాన్ని పైకి ఎత్తేది ఏ శక్తి?",
      visualPrompt: "Wide cinematic aerial shot of a passenger airplane ascending through golden sunrise clouds, realistic documentary cinematography, slow camera push-in, no text, 16:9",
      durationSeconds: 8,
      mediaLabel: "Demo prompt · image not generated"
    },
    {
      id: "scene-2",
      section: "problem",
      title: "అసలు పైకి ఎత్తేది ఏది?",
      narration: "రెక్కల ఆకారం గాలిని రెండు మార్గాలుగా విడదీస్తుంది. కానీ గాలి పైన, కింద ఒకేసారి ఎలా ప్రయాణిస్తుందో అనేది విమానం ఎగరడానికి ఏకైక కారణం కాదు.",
      visualPrompt: "Educational cutaway of airplane wing meeting airflow, clear blue studio background, arrows gently illustrating flow, scientifically accurate and uncluttered, no labels, 16:9",
      durationSeconds: 12,
      mediaLabel: "Demo prompt · image not generated"
    },
    {
      id: "scene-3",
      section: "reasoning",
      title: "రెక్క గాలిని కిందికి మళ్లిస్తుంది",
      narration: "ఇంజిన్లు విమానాన్ని ముందుకు నెడతాయి. విమానం ముందుకు కదిలే కొద్దీ, రెక్కలు గాలిని కిందికి మళ్లిస్తాయి. దానికి ప్రతిస్పందనగా రెక్కపైకి బలం పనిచేస్తుంది.",
      visualPrompt: "Slow-motion close view of an aircraft wing in flight with subtle translucent airflow streaming around it and bending downward behind the wing, documentary educational visualization, 16:9",
      durationSeconds: 11,
      mediaLabel: "Demo prompt · image not generated"
    },
    {
      id: "scene-4",
      section: "experiment",
      title: "ఇంట్లో చిన్న ప్రయోగం",
      narration: "ఒక కాగితాన్ని వేర్వేరు కోణాల్లో పట్టుకుని, దానిపై గాలి ఊదండి. గాలి దిశ మారినప్పుడు కాగితం ఎలా కదులుతుందో గమనించండి. ఇది విమాన రెక్కల గాలి ప్రవాహాన్ని సరళంగా చూపిస్తుంది.",
      visualPrompt: "Hands holding a simple paper strip near a small desk fan in a bright home science experiment, natural light, safe educational setup, 16:9",
      durationSeconds: 10,
      mediaLabel: "Demo prompt · image not generated"
    },
    {
      id: "scene-5",
      section: "discovery",
      title: "లిఫ్ట్ ఎలా ఏర్పడుతుంది?",
      narration: "రెక్క ఆకారం, దాడి కోణం, వేగం కలిసి లిఫ్ట్‌ను సృష్టిస్తాయి. రెక్క గాలిని కిందికి మళ్లించడం కూడా లిఫ్ట్‌లో ముఖ్యమైన భాగం.",
      visualPrompt: "Elegant 3D educational visualization of airflow redirected downward by an airplane wing, upward lift shown with a single soft glow rather than labels, navy background, 16:9",
      durationSeconds: 12,
      mediaLabel: "Demo prompt · image not generated"
    },
    {
      id: "scene-6",
      section: "explanation",
      title: "నాలుగు బలాల సమతుల్యత",
      narration: "విమానంపై పనిచేసే నాలుగు బలాలు: లిఫ్ట్ పైకి, బరువు కిందికి, థ్రస్ట్ ముందుకు, డ్రాగ్ వెనక్కి. ఈ బలాల సమతుల్యత విమానం ఎలా కదులుతుందో నిర్ణయిస్తుంది.",
      visualPrompt: "Clean cinematic 3D airplane in flight with four subtle directional arrows for lift weight thrust and drag, balanced scientific diagram aesthetic, no text, 16:9",
      durationSeconds: 12,
      mediaLabel: "Demo prompt · image not generated"
    },
    {
      id: "scene-7",
      section: "conclusion",
      title: "ఆకాశాన్ని అర్థం చేసుకుందాం",
      narration: "తర్వాత విమానం ఎగరడం చూసినప్పుడు, దాని రెక్కలు గాలిని ఎలా మళ్లిస్తున్నాయో గుర్తు చేసుకోండి. ప్రశ్నలు అడిగితే మన చుట్టూ ఉన్న విజ్ఞానం కనిపిస్తుంది!",
      visualPrompt: "Passenger plane silhouette gliding into a dramatic sunset above a sea of clouds, cinematic inspirational documentary finale, warm palette, 16:9",
      durationSeconds: 8,
      mediaLabel: "Demo prompt · image not generated"
    }
  ],
  status: "draft",
  createdAt: "2026-03-22T09:00:00.000Z",
  updatedAt: "2026-03-22T09:00:00.000Z",
  settings: { aspectRatio: "16:9", voice: "te_IN-google-medium", music: "none" },
  youtube: {
    title: "విమానం ఎలా ఎగురుతుంది? | లిఫ్ట్ వెనుక ఉన్న సైన్స్",
    description: "విమాన రెక్కలు గాలిని ఎలా మళ్లిస్తాయి, లిఫ్ట్ ఎలా ఏర్పడుతుంది, నాలుగు బలాలు విమానాన్ని ఎలా నియంత్రిస్తాయి? చిన్న ప్రయోగంతో తెలుసుకుందాం.",
    thumbnailPrompt: "A passenger airplane wing above golden clouds at sunrise, crisp educational documentary look, one simple question-mark motif, no written text, 16:9."
  }
};
