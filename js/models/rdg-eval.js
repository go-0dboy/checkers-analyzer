export default {
  "format": "js-russian-draughts-strategic-phase-v1",
  "version": "rdg-qresolved-teacher-r22-experimental",
  "rulesRevision": 3,
  "psqt": {
    "format": "js-russian-draughts-psqt-v1",
    "version": 1,
    "rulesRevision": 3,
    "man": [
      131,
      135,
      144,
      108,
      108,
      97,
      94,
      87,
      98,
      96,
      87,
      93,
      83,
      97,
      97,
      114
    ],
    "king": [
      304,
      268,
      318,
      293,
      281,
      294,
      302,
      312,
      286,
      323,
      291,
      316,
      320,
      299,
      335,
      304
    ],
    "tempo": 11,
    "equalKingsScale": 0.1
  },
  "phases": {
    "ending": {
      "manMobility": 3.0,
      "kingMobility": 1.25,
      "connected": 0.1648,
      "isolated": -0.9561,
      "centerMen": 5.0,
      "centerControl": 1.5,
      "passedProgress": 6.0,
      "promotionThreat": 8.0,
      "blocked": -1.8618,
      "blockade": 1.8614,
      "flankBalance": -3.0,
      "largestGroup": 0.4256,
      "backRank": 1.0767
    },
    "middle": {
      "manMobility": 3.0,
      "kingMobility": 1.25,
      "connected": 0.0,
      "isolated": -2.4354,
      "centerMen": 2.5806,
      "centerControl": 1.5,
      "passedProgress": 6.0,
      "promotionThreat": 7.4742,
      "blocked": -1.2365,
      "blockade": 2.1413,
      "flankBalance": -3.0,
      "largestGroup": 0.1451,
      "backRank": 1.2953
    },
    "opening": {
      "manMobility": 1.4728,
      "kingMobility": 0.922,
      "connected": 0.0,
      "isolated": -1.8691,
      "centerMen": 0.0,
      "centerControl": 0.8937,
      "passedProgress": 5.9355,
      "promotionThreat": 6.9413,
      "blocked": -0.233,
      "blockade": 2.5748,
      "flankBalance": -3.0,
      "largestGroup": 0.0,
      "backRank": 2.0
    }
  },
  "training": {
    "kind": "RDG expected points plus capture-resolved depth-8 teacher, bounded phase weights",
    "accepted": false,
    "sampleCounts": [
      551077,
      77786,
      170742
    ],
    "teacherSamples": [
      7877,
      2003,
      1895
    ],
    "scale": 231.70152037208024
  }
}
;
