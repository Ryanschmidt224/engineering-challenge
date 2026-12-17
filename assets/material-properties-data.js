// Room-temperature reference data. Strengths are in MPa and density in g/cm³.
// Keep properties tied to their published condition and product form.
const ati420 =
  "https://www.atimaterials.com/Products/Documents/datasheets/stainless-specialty-steel/martensitic/ati_410_420_425_mod_440a_440c_tds_en2_v2.pdf";
const ati174 =
  "https://www.atimaterials.com/Products/Documents/datasheets/stainless-specialty-steel/precipitationhardening/ati_17-4_tds_en_v2.pdf";
const carpenter440 =
  "https://www.carpentertechnology.com/hubfs/7407324/Material%20Saftey%20Data%20Sheets/440C.pdf";
const rigor =
  "https://www.voestalpine.com/highperformancemetals/pl/app/uploads/sites/249/productdb/api/tech_uddeholm-rigor_en.pdf";
const orvar =
  "https://www.uddeholm.com/app/uploads/sites/247/2024/06/tech_uddeholm-orvar-supreme_en.pdf";
const orvarHeat =
  "https://www.voestalpine.com/highperformancemetals/canada/app/uploads/sites/267/2025/11/uddeholm_orvar_supreme_htr_082024.pdf";

export const materials = [
  {
    name: "420 stainless steel",
    designation: "UNS S42000",
    family: "Martensitic stainless steel",
    sourceName: "ATI 420 technical data sheet",
    source: ati420,
    physical: { density: 7.73, conductivity: 24.2, expansion: 10.8 },
    physicalBasis:
      "ATI annealed reference. Conductivity at 100 °C. Expansion averaged over 20–200 °C.",
    conditions: [
      {
        name: "Hardened and tempered at 400 °F",
        basis: "ATI sheet samples, typical room-temperature properties.",
        mechanical: { yield: 1311, tensile: 1759, hardnessC: 48 },
        treatment: [
          [
            "Austenitize",
            "1900 °F (1038 °C), 60 min per inch of thickness for the reported samples.",
          ],
          ["Cool", "Air cool to room temperature."],
          [
            "Temper",
            "400 °F (204 °C) for 2 hours in the reported test condition.",
          ],
        ],
      },
      {
        name: "Annealed",
        basis: "ATI sheet samples, typical room-temperature properties.",
        mechanical: { yield: 355, tensile: 592, hardnessB: 85 },
      },
    ],
  },
  {
    name: "17-4 PH stainless steel",
    designation: "UNS S17400 · Type 630",
    family: "Precipitation-hardening stainless steel",
    sourceName: "ATI 17-4 technical data sheet",
    source: ati174,
    physical: { density: 7.81, modulus: 196, shearModulus: 77.2 },
    physicalBasis: "ATI density and room-temperature elastic properties.",
    conditions: [
      {
        name: "H900 · Typical",
        basis:
          "ATI typical room-temperature H900 properties. Elongation measured over 2 in.",
        mechanical: {
          yield: 1240,
          tensile: 1340,
          hardnessC: 43,
          elongation: 10,
        },
      },
      {
        name: "H900 · AMS 5604 limits",
        basis:
          "ATI summary of AMS 5604 for this product. Strengths are minimums. Hardness is the specified range.",
        mechanical: { yield: 1170, tensile: 1310, hardnessCRange: "40–47 HRC" },
      },
      {
        name: "Solution annealed · Condition A",
        basis: "ATI typical values at room temperature. Elongation over 2 in.",
        mechanical: { yield: 760, tensile: 1030, hardnessC: 33, elongation: 8 },
        physical: { density: 7.75, modulus: 196, shearModulus: 77.2 },
        treatment: [
          ["Solution anneal", "1900–1950 °F (1040–1065 °C)."],
          ["Cool", "Cool to room temperature."],
          [
            "Before service",
            "Age to the specified condition. Condition A can fracture unpredictably.",
          ],
        ],
      },
    ],
    treatment: [
      [
        "Starting condition",
        "Solution-treated Condition A. ATI lists a nominal solution-treatment temperature of 1950 °F (1066 °C).",
      ],
      ["Age harden", "900 °F ± 10 °F (482 °C ± 5 °C) for 60 ± 5 min."],
    ],
  },
  {
    name: "440C stainless steel",
    designation: "UNS S44004",
    family: "Martensitic stainless steel",
    sourceName: "Carpenter 440C data sheet",
    source: carpenter440,
    physical: {
      density: 7.62,
      modulus: 200,
      conductivity: 24.2,
      expansion: 10.08,
    },
    physicalBasis:
      "Carpenter physical properties. Conductivity at 100 °C. Expansion averaged over 0–100 °C.",
    conditions: [
      {
        name: "Hardened and tempered at 600 °F",
        basis:
          "Carpenter typical room-temperature properties. Elongation measured over 2 in.",
        mechanical: {
          yield: 1896,
          tensile: 1965,
          hardnessHB: 580,
          elongation: 2,
          reduction: 10,
        },
        treatment: [
          ["Austenitize", "1900 °F (1038 °C) for the reported sample."],
          ["Quench", "Oil quench for the reported sample."],
          ["Temper", "600 °F (316 °C) for the reported sample."],
        ],
      },
      {
        name: "Maximum-hardness temper",
        basis:
          "Carpenter approximate hardness for the low-temperature temper. Tensile data are available for the 600 °F condition.",
        mechanical: { hardnessC: 60 },
        treatment: [
          ["Austenitize", "1850–1950 °F (1010–1068 °C)."],
          ["Quench", "Warm oil or air, per the Carpenter data sheet."],
          ["Temper", "300–350 °F (149–177 °C) for at least 1 hour."],
        ],
      },
    ],
  },
  {
    name: "A2 tool steel",
    designation: "AISI A2 · 1.2363",
    family: "Cold-work tool steel",
    sourceName: "Uddeholm Rigor technical brochure",
    source: rigor,
    physical: {
      density: 7.75,
      modulus: 190,
      conductivity: 26,
      specificHeat: 460,
    },
    physicalBasis:
      "Uddeholm Rigor physical data measured at 20 °C on material hardened and tempered to 62 HRC.",
    conditions: [
      {
        name: "Hardened and tempered · 60 HRC",
        basis: "Uddeholm Rigor approximate compressive yield at 60 HRC.",
        mechanical: { hardnessC: 60, compressiveYield: 2150 },
        treatment: [
          [
            "Austenitize",
            "Typically 1720–1760 °F (940–960 °C). At 1740 °F (950 °C), the brochure gives 30 min after heat-through.",
          ],
          [
            "Quench",
            "Circulating air or pressurized gas are listed options. Select the method for the section and furnace.",
          ],
          [
            "Temper",
            "Two cycles, at least 2 hours at temperature per cycle, cooling to room temperature between them. Use the tempering curve for target hardness.",
          ],
        ],
      },
      {
        name: "Soft annealed",
        basis: "Uddeholm Rigor approximate delivery hardness.",
        mechanical: { hardnessHB: 215 },
        treatment: [
          [
            "Anneal",
            "Heat through at 1560 °F (850 °C). Furnace cool at about 20 °F/h (10 °C/h) down to 1200 °F (650 °C), then air cool.",
          ],
        ],
      },
    ],
  },
  {
    name: "H13 tool steel",
    designation: "AISI H13 · 1.2344",
    family: "Hot-work tool steel",
    sourceName: "Uddeholm Orvar Supreme technical brochure",
    source: orvar,
    physical: { density: 7.8, modulus: 210, conductivity: 25 },
    physicalBasis: "Orvar Supreme reference values at 20 °C and 45 ± 1 HRC.",
    conditions: [
      {
        name: "Hardened and tempered · 45 HRC",
        heatSource: orvarHeat,
        basis:
          "Orvar Supreme (H13 ESR), approximate room-temperature mechanical properties.",
        mechanical: { yield: 1280, tensile: 1420, hardnessC: 45 },
      },
      {
        name: "Hardened and tempered · 52 HRC",
        heatSource: orvarHeat,
        basis:
          "Orvar Supreme (H13 ESR), approximate room-temperature mechanical properties.",
        mechanical: { yield: 1520, tensile: 1820, hardnessC: 52 },
      },
      {
        name: "Soft annealed · As supplied",
        basis: "Orvar Supreme approximate delivery hardness.",
        mechanical: { hardnessHB: 180 },
        physical: { density: 7.8 },
        physicalBasis: "Mass estimate uses Orvar Supreme density at 45 HRC.",
        treatment: [
          [
            "Soft anneal",
            "Protect against oxidation. Heat through to 1560 °F (850 °C).",
          ],
          [
            "Furnace cool",
            "Cool at about 18 °F/h (10 °C/h) to 1200 °F (650 °C).",
          ],
          ["Finish", "Air cool to room temperature."],
        ],
      },
    ],
    treatment: [
      [
        "Preheat",
        "For vacuum hardening, equalize at 1200 °F (649 °C), then 1550 °F (843 °C).",
      ],
      [
        "Austenitize",
        "Normally 1885 °F (1029 °C). The guide lists 30–60 min after heat-through.",
      ],
      [
        "Quench",
        "Use the cooling rate and quench method in the guide for your furnace and section.",
      ],
      [
        "Temper",
        "Temper at least twice. At 1885 °F hardening, the guide lists 44–48 HRC after 1080 °F (582 °C) tempering and 48–52 HRC after 1020 °F (549 °C).",
      ],
    ],
  },
];
