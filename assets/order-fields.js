// The browser and the layout API use the same keys. Only presentation
// settings go to the API, never search strings, selection or order data.
const outgoing = [
  ["number", "Reference", 151],
  ["name", "Customer", 160],
  ["item", "Stock item", 210],
  ["qty", "Qty", 80],
  ["reserved", "Reserved", 106],
  ["waiting", "Backorder", 114],
  ["fulfilled", "Fulfilled", 105],
  ["status", "Status", 136],
  ["unit", "Unit", 80, false],
  ["created", "Created", 174, false],
];
const purchase = [
  ["number", "Purchase order", 160],
  ["vendor", "Vendor", 186],
];
const buyer = ["buyer", "Buyer", 135];
const expected = ["expected", "Expected", 142];
const status = ["status", "Status", 145];
const total = ["total", "Total (USD)", 130];
export const orderFields = {
  orders: outgoing,
  "purchase-orders": [
    ...purchase,
    buyer,
    status,
    expected,
    total,
    ["created", "Created", 142, false],
    ["items", "Items", 234, false],
  ],
  receiving: [
    ...purchase,
    expected,
    status,
    ["remaining", "Remaining", 227],
    ["receipt", "Receipt", 160],
    [...buyer, false],
    [...total, false],
  ],
  "work-orders": [
    ["part", "Part number", 150],
    ["number", "Work order number", 184],
    ["operation", "Operation", 190],
    ["status", "Status", 165],
    ["assigned", "Assignee", 165],
    ["qty", "Qty", 87],
    ["description", "Part name", 196, false],
    ["revision", "Revision", 116, false],
    ["notes", "Work order notes", 229, false],
  ],
};
