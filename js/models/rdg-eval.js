export default {
  "format": "js-russian-draughts-strategic-phase-v1",
  "version": "rdg-constrained-phase-experimental",
  "rulesRevision": 3,
  "psqt": {
    "format": "js-russian-draughts-psqt-v1",
    "version": 1,
    "rulesRevision": 3,
    "man": [
      132,
      136,
      139,
      110,
      106,
      100,
      93,
      86,
      97,
      95,
      85,
      92,
      80,
      99,
      98,
      120
    ],
    "king": [
      307,
      266,
      318,
      293,
      281,
      294,
      302,
      312,
      285,
      323,
      290,
      316,
      320,
      299,
      336,
      304
    ],
    "tempo": 8,
    "equalKingsScale": 0.1
  },
  "training": {
    "kind": "Constrained phase fit; preserves material scale and feature signs",
    "accepted": false,
    "sampleCounts": [
      551077,
      77786,
      170742
    ],
    "scale": 231.70088646797558
  },
  "phases": {
    "ending": {
      "manMobility": 4.0,
      "kingMobility": 1.5,
      "connected": 0.1152,
      "isolated": -2.1932,
      "centerMen": 7.0,
      "centerControl": 2.0,
      "passedProgress": 7.0,
      "promotionThreat": 10.0,
      "blocked": -2.5111,
      "blockade": 1.5539,
      "flankBalance": -4.0,
      "largestGroup": 0.2799,
      "backRank": 2.1209
    },
    "middle": {
      "manMobility": 4.0,
      "kingMobility": 1.5,
      "connected": 0.0,
      "isolated": -3.444,
      "centerMen": 3.7339,
      "centerControl": 2.0,
      "passedProgress": 7.0,
      "promotionThreat": 9.1234,
      "blocked": -1.9333,
      "blockade": 1.7411,
      "flankBalance": -4.0,
      "largestGroup": 0.0,
      "backRank": 2.4266
    },
    "opening": {
      "manMobility": 2.2212,
      "kingMobility": 1.197,
      "connected": 0.0,
      "isolated": -3.0204,
      "centerMen": 0.0,
      "centerControl": 1.3197,
      "passedProgress": 6.9202,
      "promotionThreat": 8.5843,
      "blocked": -0.7092,
      "blockade": 2.2276,
      "flankBalance": -4.0,
      "largestGroup": 0.0,
      "backRank": 3.0
    }
  }
};
