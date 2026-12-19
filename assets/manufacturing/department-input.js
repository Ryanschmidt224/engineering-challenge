import { field } from "./controls.js";
import { departmentNames } from "./departments.js";
import { node } from "../workshop-ui.js";

export function departmentInput(parent, value, people, steps, change) {
  const input = field("Department", value, change, { max: 80 });
  input.placeholder = "Direct to person";
  input.autocomplete = "off";
  input.pattern = "[^,]*";
  input.title = "Leave blank to assign directly to a person.";
  const list = node("datalist");
  list.id = "departments-" + crypto.randomUUID();
  for (const name of departmentNames(people, steps))
    list.append(new Option(name, name));
  parent.append(list);
  input.setAttribute("list", list.id);
  return input;
}
