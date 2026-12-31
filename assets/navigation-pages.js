// The Worker resolves saved home IDs through this same catalog. Only stable
// destinations belong here, never record IDs or a URL supplied by a browser.
export const sections = {
  orders: "Quotes & Orders",
  manufacturing: "Manufacture / Assemble",
  shipping: "Ship / Invoice",
  parts: "Parts & Inventory",
  resources: "Resources",
  knowledge: "Knowledge",
  departments: "Departments",
};
function group(section, entries) {
  return entries.map(([id, label, href, feature]) => ({
    id,
    label,
    href: href || "/inventory.html#" + id,
    feature,
    section,
  }));
}
export const pages = [
  ...group("orders", [
    ["order-overview", sections.orders, null, "sales"],
    ["quotes", "Quotes", null, "sales"],
    ["customer-orders", "Customer orders", null, "sales"],
    ["internal-orders", "Internal orders", null, "sales"],
    [
      "vendor-quotes",
      "Quote requests to vendors",
      "/inventory.html?rfq=#quotes",
      "sales-purchasing",
    ],
    [
      "vendor-orders",
      "Vendor purchase orders",
      "/inventory.html?queue=vendor-orders#customer-orders",
      "sales-purchasing",
    ],
    [
      "invoice-actions",
      "Invoices awaiting action",
      "/inventory.html?queue=invoice-actions#quotes",
      "sales",
    ],
    ["orders", "Purchase orders", null, "purchasing"],
    ["receiving", "Receiving", null, "purchasing"],
    [
      "configurations",
      "Configurations",
      "/inventory.html?setup=all#quotes",
      "sales",
    ],
  ]),
  ...group("manufacturing", [
    ["production-overview", "Manufacture / Assemble", null, "production"],
    ["manufacturing", "Manufacture", null, "production"],
    [
      "assemble",
      "Assemble",
      "/inventory.html?line=assemble#manufacturing",
      "production",
    ],
    [
      "department-machining",
      "Machining",
      "/departments.html?department=machining",
      "production",
    ],
    [
      "department-assembly",
      "Assembly",
      "/departments.html?department=assembly",
      "production",
    ],
    [
      "inspection",
      "Inspection",
      "/inventory.html?queue=inspection#production-overview",
      "production",
    ],
    ["stock", "Inventory", null, "inventory"],
    ["planning", "Supply planning", null, "inventory"],
    [
      "instructions",
      "Manufacturing instructions",
      "/inventory.html?shop=setup#manufacturing",
      "production",
    ],
    [
      "trace",
      "Traceability",
      "/inventory.html?shop=trace#manufacturing",
      "sales",
    ],
    ["plan", "To Make", "/inventory.html?shop=plan#manufacturing", "sales"],
    [
      "done",
      "Completed work orders",
      "/inventory.html?shop=done#manufacturing",
      "production",
    ],
  ]),
  ...group("shipping", [
    ["shipping", "Ship / Invoice", null, "sales"],
    ["ready-to-ship", "Ready to ship", null, "sales"],
    ["shipments", "Shipments", null, "sales"],
    ["invoices", "Invoices", null, "sales"],
    ["payments", "Outstanding payments", null, "sales"],
  ]),
  ...group("resources", [
    ["items", "Parts", "/items.html"],
    ["development", "Development", "/items.html?view=development"],
    ["collections", "Collections", "/items.html?collections=manage"],
    ["assemblies", "Assemblies", "/items.html?category=assemblies"],
    ["tools", "Tools & equipment", "/items.html?category=tools"],
    ["commonparts", "Catalog", "/workshop.html"],
    [
      "customers",
      "Customers",
      "/departments.html?directory=customers",
      "sales",
    ],
    ["vendors", "Vendors", "/departments.html?directory=vendors", "purchasing"],
    ["people", "People", "/departments.html?directory=people", "team"],
    ["tasks", "Tasks", "/tasks.html?view=tasks", "tasks"],
    [
      "responsibilities",
      "Responsibilities",
      "/tasks.html?view=responsibilities",
      "team",
    ],
    ["inbox", "Engineering inbox", "/tasks.html?view=inbox", "team"],
    ["my-settings", "My settings", "/items.html?view=my-settings"],
    ["settings", "Website settings", "/website-settings.html", "owner"],
  ]),
  ...group("knowledge", [
    ["knowledge", "Knowledge", "/knowledge.html"],
    ["lessons", "Lessons learned", "/knowledge.html?view=lessons"],
    ["reference", "Reference", "/calculators.html?view=reference"],
    ["calculators", "Calculators", "/calculators.html"],
    ["software", "Software", "/software.html"],
  ]),
  ...group("departments", [
    ["departments", "Departments", "/departments.html"],
    ...[
      "sales",
      "engineering",
      "purchasing",
      "shipping",
      "accounting",
      "management",
    ].map((key) => [
      "department-" + key,
      key[0].toUpperCase() + key.slice(1),
      "/departments.html?department=" + key,
      {
        sales: "sales",
        purchasing: "purchasing",
        shipping: "sales",
        accounting: "sales",
        management: "management",
      }[key],
    ]),
  ]),
];
export const pageById = new Map(pages.map((page) => [page.id, page]));
export function pageVisible(page, features, user) {
  const { production, inventory, team, purchasing } = features;
  switch (page.feature) {
    case "sales":
      return production && inventory;
    case "sales-purchasing":
      return production && inventory && purchasing;
    case "tasks":
      return production || team;
    case "management":
      return production || purchasing;
    case "owner":
      return user?.role === "admin";
    default:
      return !page.feature || !!features[page.feature];
  }
}
