// GENERATED — do not edit; run node reader/scripts/gen-qual-config.mjs
import type { QualificationConfig } from './types';

export const QUAL_CONFIG = {
  "medical": {
    "id": "medical",
    "displayName": "医師国家試験",
    "authority": "厚生労働省",
    "shortName": "医師",
    "sortOrder": 10,
    "category": "医療系",
    "naming": {
      "sessionTemplate": "第{n}回",
      "sessionUnit": "回",
      "sessionGroupLabel": "年度別",
      "bookletLabel": "冊子",
      "blockKind": "ブロック",
      "blockLabels": {
        "A": "A",
        "B": "B",
        "C": "C",
        "D": "D",
        "E": "E",
        "F": "F",
        "G": "G",
        "H": "H",
        "I": "I"
      },
      "blockTitles": {
        "A": "Aブロック",
        "B": "Bブロック",
        "C": "Cブロック",
        "D": "Dブロック",
        "E": "Eブロック",
        "F": "Fブロック",
        "G": "Gブロック",
        "H": "Hブロック",
        "I": "Iブロック"
      }
    },
    "papers": [
      {
        "id": "A",
        "label": "A",
        "shortLabel": "A",
        "order": 1,
        "numbering": "restart",
        "aliases": [
          "A"
        ],
        "subject": null
      },
      {
        "id": "B",
        "label": "B",
        "shortLabel": "B",
        "order": 2,
        "numbering": "restart",
        "aliases": [
          "B"
        ],
        "subject": null
      },
      {
        "id": "C",
        "label": "C",
        "shortLabel": "C",
        "order": 3,
        "numbering": "restart",
        "aliases": [
          "C"
        ],
        "subject": null
      },
      {
        "id": "D",
        "label": "D",
        "shortLabel": "D",
        "order": 4,
        "numbering": "restart",
        "aliases": [
          "D"
        ],
        "subject": null
      },
      {
        "id": "E",
        "label": "E",
        "shortLabel": "E",
        "order": 5,
        "numbering": "restart",
        "aliases": [
          "E"
        ],
        "subject": null
      },
      {
        "id": "F",
        "label": "F",
        "shortLabel": "F",
        "order": 6,
        "numbering": "restart",
        "aliases": [
          "F"
        ],
        "subject": null
      },
      {
        "id": "G",
        "label": "G",
        "shortLabel": "G",
        "order": 7,
        "numbering": "restart",
        "aliases": [
          "G"
        ],
        "subject": null
      },
      {
        "id": "H",
        "label": "H",
        "shortLabel": "H",
        "order": 8,
        "numbering": "restart",
        "aliases": [
          "H"
        ],
        "subject": null
      },
      {
        "id": "I",
        "label": "I",
        "shortLabel": "I",
        "order": 9,
        "numbering": "restart",
        "aliases": [
          "I"
        ],
        "subject": null
      }
    ],
    "structure": {
      "blocks": [
        {
          "id": "A",
          "label": "A"
        },
        {
          "id": "B",
          "label": "B"
        },
        {
          "id": "C",
          "label": "C"
        },
        {
          "id": "D",
          "label": "D"
        },
        {
          "id": "E",
          "label": "E"
        },
        {
          "id": "F",
          "label": "F"
        },
        {
          "id": "G",
          "label": "G"
        },
        {
          "id": "H",
          "label": "H"
        },
        {
          "id": "I",
          "label": "I"
        }
      ],
      "curriculumKind": "exam-standard",
      "curriculumLabel": "出題基準"
    },
    "attribution": {
      "sourceTemplate": "出典: {authority}ウェブサイト",
      "answerSourceLabel": "正答",
      "questionSourceTemplate": "出典: {session}{exam} {blockCode}問題 {pages}{sourcePdf}／{answerSourceLabel}: {authority}公表の{answerSourceLabel}",
      "licenseNote": "公共データ利用規約 第1.0版に基づき、転記・レイアウト変更等の加工を行っています"
    },
    "compactCode": {
      "prefix": "医",
      "example": {
        "code": "120B47",
        "session": 120,
        "block": "B",
        "number": 47
      },
      "explainTemplate": "「{code}」は第{session}回・{block}問題・{number}番です。A／B／C／Dの冊子記号と番号で指定します。"
    },
    "sessionEntries": [
      {
        "key": "111",
        "label": "第111回",
        "session": 111,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "112",
        "label": "第112回",
        "session": 112,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "113",
        "label": "第113回",
        "session": 113,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "114",
        "label": "第114回",
        "session": 114,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "115",
        "label": "第115回",
        "session": 115,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "116",
        "label": "第116回",
        "session": 116,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "117",
        "label": "第117回",
        "session": 117,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "118",
        "label": "第118回",
        "session": 118,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "119",
        "label": "第119回",
        "session": 119,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "120",
        "label": "第120回",
        "session": 120,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      }
    ]
  },
  "dentist": {
    "id": "dentist",
    "displayName": "歯科医師国家試験",
    "authority": "厚生労働省",
    "shortName": "歯科医師",
    "sortOrder": 20,
    "category": "医療系",
    "naming": {
      "sessionTemplate": "第{n}回",
      "sessionUnit": "回",
      "sessionGroupLabel": "年度別",
      "bookletLabel": "冊子",
      "blockKind": "ブロック",
      "blockLabels": {
        "A": "A",
        "B": "B",
        "C": "C",
        "D": "D"
      },
      "blockTitles": {
        "A": "Aブロック",
        "B": "Bブロック",
        "C": "Cブロック",
        "D": "Dブロック"
      }
    },
    "papers": [
      {
        "id": "A",
        "label": "A",
        "shortLabel": "A",
        "order": 1,
        "numbering": "restart",
        "aliases": [
          "A"
        ],
        "subject": null
      },
      {
        "id": "B",
        "label": "B",
        "shortLabel": "B",
        "order": 2,
        "numbering": "restart",
        "aliases": [
          "B"
        ],
        "subject": null
      },
      {
        "id": "C",
        "label": "C",
        "shortLabel": "C",
        "order": 3,
        "numbering": "restart",
        "aliases": [
          "C"
        ],
        "subject": null
      },
      {
        "id": "D",
        "label": "D",
        "shortLabel": "D",
        "order": 4,
        "numbering": "restart",
        "aliases": [
          "D"
        ],
        "subject": null
      }
    ],
    "structure": {
      "blocks": [
        {
          "id": "A",
          "label": "A"
        },
        {
          "id": "B",
          "label": "B"
        },
        {
          "id": "C",
          "label": "C"
        },
        {
          "id": "D",
          "label": "D"
        }
      ],
      "curriculumKind": "exam-standard",
      "curriculumLabel": "出題基準"
    },
    "attribution": {
      "sourceTemplate": "出典: {authority}ウェブサイト",
      "answerSourceLabel": "正答",
      "questionSourceTemplate": "出典: {session}{exam} {blockCode}問題 {pages}{sourcePdf}／{answerSourceLabel}: {authority}公表の{answerSourceLabel}",
      "licenseNote": "公共データ利用規約 第1.0版に基づき、転記・レイアウト変更等の加工を行っています"
    },
    "compactCode": {
      "prefix": "歯",
      "example": {
        "code": "119A5",
        "session": 119,
        "block": "A",
        "number": 5
      },
      "explainTemplate": "「{code}」は第{session}回・{block}問題・{number}番です。A／B／C／Dの冊子記号と番号で指定します。"
    },
    "sessionEntries": [
      {
        "key": "110",
        "label": "第110回",
        "session": 110,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "111",
        "label": "第111回",
        "session": 111,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "112",
        "label": "第112回",
        "session": 112,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "113",
        "label": "第113回",
        "session": 113,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "114",
        "label": "第114回",
        "session": 114,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "115",
        "label": "第115回",
        "session": 115,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "116",
        "label": "第116回",
        "session": 116,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "117",
        "label": "第117回",
        "session": 117,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "118",
        "label": "第118回",
        "session": 118,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "119",
        "label": "第119回",
        "session": 119,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      }
    ]
  },
  "pharmacist": {
    "id": "pharmacist",
    "displayName": "薬剤師国家試験",
    "authority": "厚生労働省",
    "shortName": "薬剤師",
    "sortOrder": 30,
    "category": "医療系",
    "naming": {
      "sessionTemplate": "第{n}回",
      "sessionUnit": "回",
      "sessionGroupLabel": "年度別",
      "bookletLabel": "冊子",
      "blockKind": "区分",
      "blockLabels": {
        "hissu": "必須",
        "riron": "理論",
        "jissen": "実践"
      },
      "blockTitles": {
        "hissu": "必須問題",
        "riron": "理論問題",
        "jissen": "実践問題"
      }
    },
    "papers": [
      {
        "id": "hissu",
        "label": "必須",
        "shortLabel": "必須",
        "order": 1,
        "numbering": "continuous",
        "aliases": [
          "必須",
          "必",
          "hissu"
        ],
        "subject": null
      },
      {
        "id": "riron",
        "label": "理論",
        "shortLabel": "理論",
        "order": 2,
        "numbering": "continuous",
        "aliases": [
          "理論",
          "論",
          "理",
          "riron"
        ],
        "subject": null
      },
      {
        "id": "jissen",
        "label": "実践",
        "shortLabel": "実践",
        "order": 3,
        "numbering": "continuous",
        "aliases": [
          "実践",
          "実",
          "jissen"
        ],
        "subject": null
      }
    ],
    "structure": {
      "blocks": [
        {
          "id": "hissu",
          "label": "必須"
        },
        {
          "id": "riron",
          "label": "理論"
        },
        {
          "id": "jissen",
          "label": "実践"
        }
      ],
      "curriculumKind": "exam-standard",
      "curriculumLabel": "出題基準"
    },
    "attribution": {
      "sourceTemplate": "出典: {authority}ウェブサイト",
      "answerSourceLabel": "正答",
      "questionSourceTemplate": "出典: {session}{exam} {blockCode}問題 {pages}{sourcePdf}／{answerSourceLabel}: {authority}公表の{answerSourceLabel}",
      "licenseNote": "公共データ利用規約 第1.0版に基づき、転記・レイアウト変更等の加工を行っています"
    },
    "compactCode": {
      "prefix": "薬",
      "example": {
        "code": "102実践201",
        "session": 102,
        "block": "jissen",
        "number": 201
      },
      "explainTemplate": "「{code}」は第{session}回・{block}問題・{number}番です。「102必須15」のように必須／理論／実践で指定できます。"
    },
    "sessionEntries": [
      {
        "key": "102",
        "label": "第102回",
        "session": 102,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "103",
        "label": "第103回",
        "session": 103,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "104",
        "label": "第104回",
        "session": 104,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "105",
        "label": "第105回",
        "session": 105,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "106",
        "label": "第106回",
        "session": 106,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "107",
        "label": "第107回",
        "session": 107,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "108",
        "label": "第108回",
        "session": 108,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "109",
        "label": "第109回",
        "session": 109,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "110",
        "label": "第110回",
        "session": 110,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "111",
        "label": "第111回",
        "session": 111,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      }
    ]
  },
  "nurse": {
    "id": "nurse",
    "displayName": "看護師国家試験",
    "authority": "厚生労働省",
    "shortName": "看護師",
    "sortOrder": 40,
    "category": "医療系",
    "naming": {
      "sessionTemplate": "第{n}回",
      "sessionUnit": "回",
      "sessionGroupLabel": "年度別",
      "bookletLabel": "冊子",
      "blockKind": "ブロック",
      "blockLabels": {
        "AM": "午前",
        "PM": "午後"
      },
      "blockTitles": {
        "AM": "午前",
        "PM": "午後"
      }
    },
    "papers": [
      {
        "id": "AM",
        "label": "午前",
        "shortLabel": "AM",
        "order": 1,
        "numbering": "restart",
        "aliases": [
          "午前",
          "AM",
          "前"
        ],
        "subject": null
      },
      {
        "id": "PM",
        "label": "午後",
        "shortLabel": "PM",
        "order": 2,
        "numbering": "restart",
        "aliases": [
          "午後",
          "PM",
          "後"
        ],
        "subject": null
      }
    ],
    "structure": {
      "blocks": [
        {
          "id": "AM",
          "label": "午前"
        },
        {
          "id": "PM",
          "label": "午後"
        }
      ],
      "curriculumKind": "exam-standard",
      "curriculumLabel": "出題基準"
    },
    "attribution": {
      "sourceTemplate": "出典: {authority}ウェブサイト",
      "answerSourceLabel": "正答",
      "questionSourceTemplate": "出典: {session}{exam} {blockCode}問題 {pages}{sourcePdf}／{answerSourceLabel}: {authority}公表の{answerSourceLabel}",
      "licenseNote": "公共データ利用規約 第1.0版に基づき、転記・レイアウト変更等の加工を行っています"
    },
    "compactCode": {
      "prefix": "看",
      "example": {
        "code": "115AM47",
        "session": 115,
        "block": "AM",
        "number": 47
      },
      "explainTemplate": "「{code}」は第{session}回・{block}・{number}番です。AM／PM（午前／午後でも可）と番号で指定します。"
    },
    "sessionEntries": [
      {
        "key": "106",
        "label": "第106回",
        "session": 106,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "107",
        "label": "第107回",
        "session": 107,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "108",
        "label": "第108回",
        "session": 108,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "109",
        "label": "第109回",
        "session": 109,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "110",
        "label": "第110回",
        "session": 110,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "111",
        "label": "第111回",
        "session": 111,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "112",
        "label": "第112回",
        "session": 112,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "113",
        "label": "第113回",
        "session": 113,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "114",
        "label": "第114回",
        "session": 114,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "115",
        "label": "第115回",
        "session": 115,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      }
    ]
  },
  "phn": {
    "id": "phn",
    "displayName": "保健師国家試験",
    "authority": "厚生労働省",
    "shortName": "保健師",
    "sortOrder": 50,
    "category": "医療系",
    "naming": {
      "sessionTemplate": "第{n}回",
      "sessionUnit": "回",
      "sessionGroupLabel": "年度別",
      "bookletLabel": "冊子",
      "blockKind": "ブロック",
      "blockLabels": {
        "AM": "午前",
        "PM": "午後"
      },
      "blockTitles": {
        "AM": "午前",
        "PM": "午後"
      }
    },
    "papers": [
      {
        "id": "AM",
        "label": "午前",
        "shortLabel": "AM",
        "order": 1,
        "numbering": "restart",
        "aliases": [
          "午前",
          "AM",
          "前"
        ],
        "subject": null
      },
      {
        "id": "PM",
        "label": "午後",
        "shortLabel": "PM",
        "order": 2,
        "numbering": "restart",
        "aliases": [
          "午後",
          "PM",
          "後"
        ],
        "subject": null
      }
    ],
    "structure": {
      "blocks": [
        {
          "id": "AM",
          "label": "午前"
        },
        {
          "id": "PM",
          "label": "午後"
        }
      ],
      "curriculumKind": "exam-standard",
      "curriculumLabel": "出題基準"
    },
    "attribution": {
      "sourceTemplate": "出典: {authority}ウェブサイト",
      "answerSourceLabel": "正答",
      "questionSourceTemplate": "出典: {session}{exam} {blockCode}問題 {pages}{sourcePdf}／{answerSourceLabel}: {authority}公表の{answerSourceLabel}",
      "licenseNote": "公共データ利用規約 第1.0版に基づき、転記・レイアウト変更等の加工を行っています"
    },
    "compactCode": {
      "prefix": "保",
      "example": {
        "code": "112PM30",
        "session": 112,
        "block": "PM",
        "number": 30
      },
      "explainTemplate": "「{code}」は第{session}回・{block}・{number}番です。AM／PM（午前／午後でも可）と番号で指定します。"
    },
    "sessionEntries": [
      {
        "key": "103",
        "label": "第103回",
        "session": 103,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "104",
        "label": "第104回",
        "session": 104,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "105",
        "label": "第105回",
        "session": 105,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "106",
        "label": "第106回",
        "session": 106,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "107",
        "label": "第107回",
        "session": 107,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "108",
        "label": "第108回",
        "session": 108,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "109",
        "label": "第109回",
        "session": 109,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "110",
        "label": "第110回",
        "session": 110,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "111",
        "label": "第111回",
        "session": 111,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "112",
        "label": "第112回",
        "session": 112,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      }
    ]
  },
  "midwife": {
    "id": "midwife",
    "displayName": "助産師国家試験",
    "authority": "厚生労働省",
    "shortName": "助産師",
    "sortOrder": 60,
    "category": "医療系",
    "naming": {
      "sessionTemplate": "第{n}回",
      "sessionUnit": "回",
      "sessionGroupLabel": "年度別",
      "bookletLabel": "冊子",
      "blockKind": "ブロック",
      "blockLabels": {
        "AM": "午前",
        "PM": "午後"
      },
      "blockTitles": {
        "AM": "午前",
        "PM": "午後"
      }
    },
    "papers": [
      {
        "id": "AM",
        "label": "午前",
        "shortLabel": "AM",
        "order": 1,
        "numbering": "restart",
        "aliases": [
          "午前",
          "AM",
          "前"
        ],
        "subject": null
      },
      {
        "id": "PM",
        "label": "午後",
        "shortLabel": "PM",
        "order": 2,
        "numbering": "restart",
        "aliases": [
          "午後",
          "PM",
          "後"
        ],
        "subject": null
      }
    ],
    "structure": {
      "blocks": [
        {
          "id": "AM",
          "label": "午前"
        },
        {
          "id": "PM",
          "label": "午後"
        }
      ],
      "curriculumKind": "exam-standard",
      "curriculumLabel": "出題基準"
    },
    "attribution": {
      "sourceTemplate": "出典: {authority}ウェブサイト",
      "answerSourceLabel": "正答",
      "questionSourceTemplate": "出典: {session}{exam} {blockCode}問題 {pages}{sourcePdf}／{answerSourceLabel}: {authority}公表の{answerSourceLabel}",
      "licenseNote": "公共データ利用規約 第1.0版に基づき、転記・レイアウト変更等の加工を行っています"
    },
    "compactCode": {
      "prefix": "助",
      "example": {
        "code": "109AM30",
        "session": 109,
        "block": "AM",
        "number": 30
      },
      "explainTemplate": "「{code}」は第{session}回・{block}・{number}番です。AM／PM（午前／午後でも可）と番号で指定します。"
    },
    "sessionEntries": [
      {
        "key": "100",
        "label": "第100回",
        "session": 100,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "101",
        "label": "第101回",
        "session": 101,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "102",
        "label": "第102回",
        "session": 102,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "103",
        "label": "第103回",
        "session": 103,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "104",
        "label": "第104回",
        "session": 104,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "105",
        "label": "第105回",
        "session": 105,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "106",
        "label": "第106回",
        "session": 106,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "107",
        "label": "第107回",
        "session": 107,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "108",
        "label": "第108回",
        "session": 108,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "109",
        "label": "第109回",
        "session": 109,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      }
    ]
  },
  "radiographer": {
    "id": "radiographer",
    "displayName": "診療放射線技師国家試験",
    "authority": "厚生労働省",
    "shortName": "診療放射線技師",
    "sortOrder": 70,
    "category": "医療系",
    "naming": {
      "sessionTemplate": "第{n}回",
      "sessionUnit": "回",
      "sessionGroupLabel": "年度別",
      "bookletLabel": "冊子",
      "blockKind": "ブロック",
      "blockLabels": {
        "AM": "午前",
        "PM": "午後"
      },
      "blockTitles": {
        "AM": "午前",
        "PM": "午後"
      }
    },
    "papers": [
      {
        "id": "AM",
        "label": "午前",
        "shortLabel": "AM",
        "order": 1,
        "numbering": "restart",
        "aliases": [
          "午前",
          "AM",
          "前"
        ],
        "subject": null
      },
      {
        "id": "PM",
        "label": "午後",
        "shortLabel": "PM",
        "order": 2,
        "numbering": "restart",
        "aliases": [
          "午後",
          "PM",
          "後"
        ],
        "subject": null
      }
    ],
    "structure": {
      "blocks": [
        {
          "id": "AM",
          "label": "午前"
        },
        {
          "id": "PM",
          "label": "午後"
        }
      ],
      "curriculumKind": "exam-standard",
      "curriculumLabel": "出題基準"
    },
    "attribution": {
      "sourceTemplate": "出典: {authority}ウェブサイト",
      "answerSourceLabel": "正答",
      "questionSourceTemplate": "出典: {session}{exam} {blockCode}問題 {pages}{sourcePdf}／{answerSourceLabel}: {authority}公表の{answerSourceLabel}",
      "licenseNote": "公共データ利用規約 第1.0版に基づき、転記・レイアウト変更等の加工を行っています"
    },
    "compactCode": {
      "prefix": "放",
      "example": {
        "code": "78PM40",
        "session": 78,
        "block": "PM",
        "number": 40
      },
      "explainTemplate": "「{code}」は第{session}回・{block}・{number}番です。AM／PM（午前／午後でも可）と番号で指定します。"
    },
    "sessionEntries": [
      {
        "key": "69",
        "label": "第69回",
        "session": 69,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "70",
        "label": "第70回",
        "session": 70,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "71",
        "label": "第71回",
        "session": 71,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "72",
        "label": "第72回",
        "session": 72,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "73",
        "label": "第73回",
        "session": 73,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "74",
        "label": "第74回",
        "session": 74,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "75",
        "label": "第75回",
        "session": 75,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "76",
        "label": "第76回",
        "session": 76,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "77",
        "label": "第77回",
        "session": 77,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "78",
        "label": "第78回",
        "session": 78,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      }
    ]
  },
  "lab-technologist": {
    "id": "lab-technologist",
    "displayName": "臨床検査技師国家試験",
    "authority": "厚生労働省",
    "shortName": "臨床検査技師",
    "sortOrder": 80,
    "category": "医療系",
    "naming": {
      "sessionTemplate": "第{n}回",
      "sessionUnit": "回",
      "sessionGroupLabel": "年度別",
      "bookletLabel": "冊子",
      "blockKind": "ブロック",
      "blockLabels": {
        "AM": "午前",
        "PM": "午後"
      },
      "blockTitles": {
        "AM": "午前",
        "PM": "午後"
      }
    },
    "papers": [
      {
        "id": "AM",
        "label": "午前",
        "shortLabel": "AM",
        "order": 1,
        "numbering": "restart",
        "aliases": [
          "午前",
          "AM",
          "前"
        ],
        "subject": null
      },
      {
        "id": "PM",
        "label": "午後",
        "shortLabel": "PM",
        "order": 2,
        "numbering": "restart",
        "aliases": [
          "午後",
          "PM",
          "後"
        ],
        "subject": null
      }
    ],
    "structure": {
      "blocks": [
        {
          "id": "AM",
          "label": "午前"
        },
        {
          "id": "PM",
          "label": "午後"
        }
      ],
      "curriculumKind": "exam-standard",
      "curriculumLabel": "出題基準"
    },
    "attribution": {
      "sourceTemplate": "出典: {authority}ウェブサイト",
      "answerSourceLabel": "正答",
      "questionSourceTemplate": "出典: {session}{exam} {blockCode}問題 {pages}{sourcePdf}／{answerSourceLabel}: {authority}公表の{answerSourceLabel}",
      "licenseNote": "公共データ利用規約 第1.0版に基づき、転記・レイアウト変更等の加工を行っています"
    },
    "compactCode": {
      "prefix": "検",
      "example": {
        "code": "72AM40",
        "session": 72,
        "block": "AM",
        "number": 40
      },
      "explainTemplate": "「{code}」は第{session}回・{block}・{number}番です。AM／PM（午前／午後でも可）と番号で指定します。"
    },
    "sessionEntries": [
      {
        "key": "63",
        "label": "第63回",
        "session": 63,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "64",
        "label": "第64回",
        "session": 64,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "65",
        "label": "第65回",
        "session": 65,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "66",
        "label": "第66回",
        "session": 66,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "67",
        "label": "第67回",
        "session": 67,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "68",
        "label": "第68回",
        "session": 68,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "69",
        "label": "第69回",
        "session": 69,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "70",
        "label": "第70回",
        "session": 70,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "71",
        "label": "第71回",
        "session": 71,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "72",
        "label": "第72回",
        "session": 72,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      }
    ]
  },
  "physical-therapist": {
    "id": "physical-therapist",
    "displayName": "理学療法士国家試験",
    "authority": "厚生労働省",
    "shortName": "理学療法士",
    "sortOrder": 90,
    "category": "医療系",
    "naming": {
      "sessionTemplate": "第{n}回",
      "sessionUnit": "回",
      "sessionGroupLabel": "年度別",
      "bookletLabel": "冊子",
      "blockKind": "ブロック",
      "blockLabels": {
        "AM": "午前",
        "PM": "午後"
      },
      "blockTitles": {
        "AM": "午前",
        "PM": "午後"
      }
    },
    "papers": [
      {
        "id": "AM",
        "label": "午前",
        "shortLabel": "AM",
        "order": 1,
        "numbering": "restart",
        "aliases": [
          "午前",
          "AM",
          "前"
        ],
        "subject": null
      },
      {
        "id": "PM",
        "label": "午後",
        "shortLabel": "PM",
        "order": 2,
        "numbering": "restart",
        "aliases": [
          "午後",
          "PM",
          "後"
        ],
        "subject": null
      }
    ],
    "structure": {
      "blocks": [
        {
          "id": "AM",
          "label": "午前"
        },
        {
          "id": "PM",
          "label": "午後"
        }
      ],
      "curriculumKind": "exam-standard",
      "curriculumLabel": "出題基準"
    },
    "attribution": {
      "sourceTemplate": "出典: {authority}ウェブサイト",
      "answerSourceLabel": "正答",
      "questionSourceTemplate": "出典: {session}{exam} {blockCode}問題 {pages}{sourcePdf}／{answerSourceLabel}: {authority}公表の{answerSourceLabel}",
      "licenseNote": "公共データ利用規約 第1.0版に基づき、転記・レイアウト変更等の加工を行っています"
    },
    "compactCode": {
      "prefix": "PT",
      "example": {
        "code": "61AM40",
        "session": 61,
        "block": "AM",
        "number": 40
      },
      "explainTemplate": "「{code}」は第{session}回・{block}・{number}番です。AM／PM（午前／午後でも可）と番号で指定します。"
    },
    "sessionEntries": [
      {
        "key": "52",
        "label": "第52回",
        "session": 52,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "53",
        "label": "第53回",
        "session": 53,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "54",
        "label": "第54回",
        "session": 54,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "55",
        "label": "第55回",
        "session": 55,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "56",
        "label": "第56回",
        "session": 56,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "57",
        "label": "第57回",
        "session": 57,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "58",
        "label": "第58回",
        "session": 58,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "59",
        "label": "第59回",
        "session": 59,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "60",
        "label": "第60回",
        "session": 60,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "61",
        "label": "第61回",
        "session": 61,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      }
    ]
  },
  "occupational-therapist": {
    "id": "occupational-therapist",
    "displayName": "作業療法士国家試験",
    "authority": "厚生労働省",
    "shortName": "作業療法士",
    "sortOrder": 100,
    "category": "医療系",
    "naming": {
      "sessionTemplate": "第{n}回",
      "sessionUnit": "回",
      "sessionGroupLabel": "年度別",
      "bookletLabel": "冊子",
      "blockKind": "ブロック",
      "blockLabels": {
        "AM": "午前",
        "PM": "午後"
      },
      "blockTitles": {
        "AM": "午前",
        "PM": "午後"
      }
    },
    "papers": [
      {
        "id": "AM",
        "label": "午前",
        "shortLabel": "AM",
        "order": 1,
        "numbering": "restart",
        "aliases": [
          "午前",
          "AM",
          "前"
        ],
        "subject": null
      },
      {
        "id": "PM",
        "label": "午後",
        "shortLabel": "PM",
        "order": 2,
        "numbering": "restart",
        "aliases": [
          "午後",
          "PM",
          "後"
        ],
        "subject": null
      }
    ],
    "structure": {
      "blocks": [
        {
          "id": "AM",
          "label": "午前"
        },
        {
          "id": "PM",
          "label": "午後"
        }
      ],
      "curriculumKind": "exam-standard",
      "curriculumLabel": "出題基準"
    },
    "attribution": {
      "sourceTemplate": "出典: {authority}ウェブサイト",
      "answerSourceLabel": "正答",
      "questionSourceTemplate": "出典: {session}{exam} {blockCode}問題 {pages}{sourcePdf}／{answerSourceLabel}: {authority}公表の{answerSourceLabel}",
      "licenseNote": "公共データ利用規約 第1.0版に基づき、転記・レイアウト変更等の加工を行っています"
    },
    "compactCode": {
      "prefix": "作",
      "example": {
        "code": "61PM40",
        "session": 61,
        "block": "PM",
        "number": 40
      },
      "explainTemplate": "「{code}」は第{session}回・{block}・{number}番です。AM／PM（午前／午後でも可）と番号で指定します。"
    },
    "sessionEntries": [
      {
        "key": "52",
        "label": "第52回",
        "session": 52,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "53",
        "label": "第53回",
        "session": 53,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "54",
        "label": "第54回",
        "session": 54,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "55",
        "label": "第55回",
        "session": 55,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "56",
        "label": "第56回",
        "session": 56,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "57",
        "label": "第57回",
        "session": 57,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "58",
        "label": "第58回",
        "session": 58,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "59",
        "label": "第59回",
        "session": 59,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "60",
        "label": "第60回",
        "session": 60,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "61",
        "label": "第61回",
        "session": 61,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      }
    ]
  },
  "dietitian": {
    "id": "dietitian",
    "displayName": "管理栄養士国家試験",
    "authority": "厚生労働省",
    "shortName": "管理栄養士",
    "sortOrder": 110,
    "category": "医療系",
    "naming": {
      "sessionTemplate": "第{n}回",
      "sessionUnit": "回",
      "sessionGroupLabel": "年度別",
      "bookletLabel": "冊子",
      "blockKind": "ブロック",
      "blockLabels": {
        "AM": "午前",
        "PM": "午後"
      },
      "blockTitles": {
        "AM": "午前",
        "PM": "午後"
      }
    },
    "papers": [
      {
        "id": "AM",
        "label": "午前",
        "shortLabel": "AM",
        "order": 1,
        "numbering": "restart",
        "aliases": [
          "午前",
          "AM",
          "前"
        ],
        "subject": null
      },
      {
        "id": "PM",
        "label": "午後",
        "shortLabel": "PM",
        "order": 2,
        "numbering": "restart",
        "aliases": [
          "午後",
          "PM",
          "後"
        ],
        "subject": null
      }
    ],
    "structure": {
      "blocks": [
        {
          "id": "AM",
          "label": "午前"
        },
        {
          "id": "PM",
          "label": "午後"
        }
      ],
      "curriculumKind": "exam-standard",
      "curriculumLabel": "出題基準"
    },
    "attribution": {
      "sourceTemplate": "出典: {authority}ウェブサイト",
      "answerSourceLabel": "正答",
      "questionSourceTemplate": "出典: {session}{exam} {blockCode}問題 {pages}{sourcePdf}／{answerSourceLabel}: {authority}公表の{answerSourceLabel}",
      "licenseNote": "公共データ利用規約 第1.0版に基づき、転記・レイアウト変更等の加工を行っています"
    },
    "compactCode": {
      "prefix": "栄",
      "example": {
        "code": "40AM40",
        "session": 40,
        "block": "AM",
        "number": 40
      },
      "explainTemplate": "「{code}」は第{session}回・{block}・{number}番です。AM／PM（午前／午後でも可）と番号で指定します。"
    },
    "sessionEntries": [
      {
        "key": "31",
        "label": "第31回",
        "session": 31,
        "year": null,
        "term": null,
        "status": "grading-pending",
        "codeAliases": []
      },
      {
        "key": "32",
        "label": "第32回",
        "session": 32,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "33",
        "label": "第33回",
        "session": 33,
        "year": null,
        "term": null,
        "status": "grading-pending",
        "codeAliases": []
      },
      {
        "key": "34",
        "label": "第34回",
        "session": 34,
        "year": null,
        "term": null,
        "status": "grading-pending",
        "codeAliases": []
      },
      {
        "key": "35",
        "label": "第35回",
        "session": 35,
        "year": null,
        "term": null,
        "status": "grading-pending",
        "codeAliases": []
      },
      {
        "key": "36",
        "label": "第36回",
        "session": 36,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "37",
        "label": "第37回",
        "session": 37,
        "year": null,
        "term": null,
        "status": "missing",
        "codeAliases": []
      },
      {
        "key": "38",
        "label": "第38回",
        "session": 38,
        "year": null,
        "term": null,
        "status": "grading-pending",
        "codeAliases": []
      },
      {
        "key": "39",
        "label": "第39回",
        "session": 39,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      },
      {
        "key": "40",
        "label": "第40回",
        "session": 40,
        "year": null,
        "term": null,
        "status": "published",
        "codeAliases": []
      }
    ]
  }
} satisfies Record<string, QualificationConfig>;
