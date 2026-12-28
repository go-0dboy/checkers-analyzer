export default {
  "format": "js-russian-draughts-strategic-phase-v1",
  "version": "rdg-wdl-phase-v2-experimental",
  "rulesRevision": 3,
  "psqt": {
    "format": "js-russian-draughts-psqt-v1",
    "version": 1,
    "rulesRevision": 3,
    "man": [
      132,
      136,
      138,
      102,
      105,
      99,
      96,
      87,
      99,
      97,
      87,
      97,
      81,
      99,
      96,
      117
    ],
    "king": [
      307,
      266,
      319,
      294,
      282,
      293,
      303,
      310,
      286,
      322,
      291,
      315,
      320,
      300,
      337,
      305
    ],
    "tempo": 9,
    "equalKingsScale": 0.1
  },
  "training": {
    "kind": "RDG phase strategic expected-score fit",
    "rules": "ru64-r19-full-route-ascii-v1",
    "sampleCounts": [
      551077,
      77786,
      170742
    ],
    "scale": 231.70088646797558,
    "selected": {
      "lambda": 0.002,
      "strategic_only": false,
      "iterations": 40,
      "converged": true,
      "train": {
        "loss": 0.6801165446423554,
        "brier": 0.08250580963809913,
        "mae": 0.1954534856450679,
        "decisive_accuracy": 0.6539483294530346,
        "samples": 551077
      },
      "dev": {
        "loss": 0.6814158731411568,
        "brier": 0.08430000520188999,
        "mae": 0.19846383496034228,
        "decisive_accuracy": 0.6440098119861861,
        "samples": 77786
      },
      "seconds": 1.8829085229999976
    },
    "accepted": false,
    "phase_fit": {
      "lam": 0.002,
      "nit": 18,
      "success": true,
      "dev": {
        "loss": 0.6806922299385018,
        "brier": 0.08395600200397145,
        "mae": 0.19825266684669648,
        "decisive_accuracy": 0.6501433890561605,
        "samples": 77786
      }
    }
  },
  "phases": {
    "ending": {
      "manMobility": 18.2938,
      "kingMobility": 11.9053,
      "connected": -11.0716,
      "isolated": -10.615,
      "centerMen": 8.9679,
      "centerControl": 4.9746,
      "passedProgress": 14.9411,
      "promotionThreat": 18.3039,
      "blocked": 4.251,
      "blockade": 1.4826,
      "flankBalance": -9.1118,
      "largestGroup": 8.2188,
      "backRank": 2.4508
    },
    "middle": {
      "manMobility": 11.4902,
      "kingMobility": 10.1452,
      "connected": -11.6467,
      "isolated": -12.2728,
      "centerMen": 1.6722,
      "centerControl": 3.4201,
      "passedProgress": 13.8938,
      "promotionThreat": 14.438,
      "blocked": 4.3578,
      "blockade": 1.1769,
      "flankBalance": -8.9441,
      "largestGroup": 7.8704,
      "backRank": 4.1167
    },
    "opening": {
      "manMobility": 5.9481,
      "kingMobility": 9.3454,
      "connected": -11.4342,
      "isolated": -11.2844,
      "centerMen": -6.0338,
      "centerControl": 1.2489,
      "passedProgress": 13.8981,
      "promotionThreat": 13.3041,
      "blocked": 6.3715,
      "blockade": 1.5135,
      "flankBalance": -8.1769,
      "largestGroup": 6.1086,
      "backRank": 5.8028
    }
  }
};
