// Typical unfilled stock. Keep each mechanical and physical set on its own grade.
// Strength in MPa, tensile modulus in GPa, density in g/cm³, expansion in µm/m·°C.
const ta4610 = {
  product: "Permabond TA4610",
  type: "toughened acrylic",
  primer: "None required.",
  sheet: "https://permabond.com/wp-content/uploads/2025/11/TA4610_TDS-1.pdf",
  apply: "Use a 1:1 static mixer. Lay a thin bead and join within 5 min.",
  hold: "Clamp until firm, typically 40–50 min.",
  time: ["Full cure in 48 h at 73 °F.", "Full cure in 48 h at 23 °C."],
};
const plasticsData =
  "https://www.professionalplastics.com/professionalplastics/content/";
export const plastics = [
  {
    name: "Acetal",
    designation: "POM",
    family: "Unfilled acetal",
    sourceName: "Acetal and Delrin properties",
    source: plasticsData + "Acetal_Delrin.pdf",
    conditions: [
      {
        name: "Copolymer (POM-C)",
        mechanical: { strength: 65.5, rockwell: "M88 / R120", breakStrain: 30 },
        physical: { density: 1.41, tensileModulus: 2.758, expansion: 97.2 },
      },
      {
        name: "Delrin homopolymer (POM-H)",
        mechanical: {
          strength: 75.84,
          rockwell: "M89 / R122",
          breakStrain: 30,
        },
        physical: { density: 1.41, tensileModulus: 3.103, expansion: 84.6 },
      },
    ],
    bond: {
      ...ta4610,
      prep: "Scuff both faces with a red abrasive pad. Wipe with isopropyl alcohol and let dry.",
      caution: "Difficult to bond. Test on scrap first.",
      guide: "https://permabond.com/materials_bonded/how-to-bond-acetal/",
    },
  },
  {
    name: "Acrylic",
    designation: "PMMA",
    family: "ACRYLITE cell cast sheet",
    sourceName: "ACRYLITE cast sheet properties",
    source:
      "https://www.acrylite.co/files/content/acrylite.co/documents/product-information/block/ACRYLITE-cast-Physical-Properties.pdf#page=6",
    conditions: [
      {
        name: "Cell cast",
        mechanical: { strength: 69, rockwell: "M94", breakStrain: 4.2 },
        physical: { density: 1.19, tensileModulus: 2.8, expansion: 72 },
      },
    ],
    bond: {
      product: "SCIGRIP SG42",
      type: "clear acrylic",
      primer: "None required.",
      sheet:
        "https://www.curbellplastics.com/wp-content/uploads/2022/11/SCIGRIP-42-Data-Sheet.pdf",
      prep: "Wash with mild soap, rinse and dry. Alcohol and acetone can cause crazing.",
      mix: "10:1",
      discard: ["6–12 in", "15–30 cm"],
      apply: "Apply a bead. Join within 15 min.",
      hold: "Fixture for 2 h. Handle after 4 h.",
      time: "Machine after 24 h. About 80% strength at 72 h.",
      guide:
        "https://www.acrylite.co/resources/knowledge-base/article/do-i-need-to-clean-parts-prior-to-solvent-bonding?category=cementing",
    },
  },
  {
    name: "PEEK",
    designation: "PEEK",
    family: "Unfilled polyetheretherketone",
    sourceName: "PEEK properties",
    source: plasticsData + "downloads/PEEK.pdf",
    conditions: [
      {
        name: "Unfilled",
        mechanical: { strength: 110.32, rockwell: "M100", breakStrain: 20 },
        physical: { density: 1.31, tensileModulus: 3.447, expansion: 46.8 },
      },
    ],
    bond: {
      ...ta4610,
      prep: "Degrease both faces with isopropyl alcohol. Let dry completely.",
      caution: [
        "Difficult to bond. Test at service temperature. Adhesive limit 212 °F.",
        "Difficult to bond. Test at service temperature. Adhesive limit 100 °C.",
      ],
      guide:
        "https://www.permabond.com/wp-content/uploads/2021/10/FLYER_TA4600-Series-100721.pdf",
    },
  },
  {
    name: "Polycarbonate",
    designation: "PC",
    family: "TUFFAK GP sheet",
    sourceName: "TUFFAK GP sheet properties",
    source:
      "https://plaskolite.com/docs/default-source/pds/pds329_tuf_gp_metric.pdf",
    conditions: [
      {
        name: "General purpose",
        mechanical: {
          plasticYield: 62,
          tensile: 66,
          rockwell: "M70 / R118",
          breakStrain: 110,
        },
        physical: { density: 1.2, tensileModulus: 2.34, expansion: 68 },
      },
    ],
    bond: {
      product: "SCIGRIP 55",
      type: "clear polyurethane",
      primer: "None specified.",
      sheet: "https://www.scigripadhesives.com/TDS/55_0814_US_TDS-3.pdf",
      prep: "Clean and dry both faces. Avoid acetone and forced fits to prevent cracking.",
      mix: "1:1",
      discard: ["1–2 in", "25–50 mm"],
      apply: "Apply a bead. Join within 5 min.",
      hold: "Fixture for 1–2 h.",
      time: "About 80% strength at 72 h.",
      guide:
        "https://permabond.com/materials_bonded/polycarbonate-bonding-with-industrial-adhesives/",
    },
  },
  {
    name: "PVC",
    designation: "PVC-U",
    family: "Rigid Type I sheet",
    sourceName: "Type I PVC sheet properties",
    source: plasticsData + "downloads/PVCType1Properties.pdf",
    conditions: [
      {
        name: "Rigid Type I",
        mechanical: { plasticYield: 51.71, rockwell: "R115" },
        physical: { density: 1.42, tensileModulus: 2.834, expansion: 58 },
      },
    ],
    bond: {
      product: "Weld-On 2007",
      type: "solvent cement",
      primer: "None specified for sheet.",
      sheet:
        "https://assemblyadhesives.com/wp-content/uploads/2020/documentation/vinyls-pvc-cpvc/ips_weld-on_2007_TDS_0120.pdf",
      prep: "Smooth and clean both faces. Dry-fit without forcing.",
      apply:
        "Brush cement on both faces. Press together immediately while wet.",
      hold: "Clamp snug joints for at least 3 min. Difficult joints may need hours.",
      time: "About 80% strength in 24–48 h.",
      title: "Bonding rigid PVC sheet to itself",
      guide:
        "https://assemblyadhesives.com/products/vinyls-pvc-cpvc/weld-on-2007/",
    },
    pipe: {
      primer: "Oatey Purple Primer",
      product:
        "https://www.oatey.com/products/P_038753314839/oatey-purple-primer?upc=038753307589",
      guide: "https://www.oatey.com/resources/project-guides/solvent-welding",
      steps: [
        ["Prep", "Deburr, chamfer, dry-fit and clean."],
        [
          "Prime",
          "Prime the fitting socket, then the pipe end, then the socket again.",
        ],
        [
          "Cement",
          "While primer is wet, apply pipe-rated PVC cement to the pipe, socket, then pipe again.",
        ],
        [
          "Join",
          "Seat fully with a quarter turn. Hold 30 seconds or longer if needed.",
        ],
        [
          "Cure",
          "Follow the cement’s cure chart before pressure testing. Never test with compressed gas.",
        ],
      ],
      exception:
        "Skip primer only if the cement instructions and local code both allow it.",
    },
  },
];
