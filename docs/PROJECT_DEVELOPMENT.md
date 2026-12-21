# Tests & Development

Open **Tests & Development** directly below **Project history** in the project sidebar. The test list and statuses appear in the main panel. Use **New test** to create a test or **Move existing project** to attach an existing project. Select the test to use its existing part, software, photo, CAD, project overview and history pages. Its full engineering workspace remains intact.

**New test** and **Edit test** share the test’s own **Project details**. Enter the short description, description, tags, goal, success criteria and plan once. Use **Plan** for the test procedure. The test name is the project name. Only the name is required to create a test. Changes to an existing goal, success criteria or plan use the same revision history and reason for change on both screens.

Status, department, assignment, results and conclusion belong to the test. Older tests keep any separately recorded objective and procedure under **Original test notes**. Saving a test and its project details uses a single revision. The parent’s details stay unchanged.

A test is a project with an owner-scoped parent relationship stored in its versioned overview. Its permanent project number and record IDs never change when converting. Project catalog rows for attached tests are excluded from the main Projects screen. Their existing item placements, manufacturing routes, purchases and quantities stay in the test's own workspace; the parent production BOM and part counts never traverse a test. Global Items and explicitly selected test purchasing remain available.

The command guard requires an active, owned, top-level parent and prevents self-links or moving a project that contains tests. One level of tests is supported. Promotion clears the parent link while retaining the test fields. If a parent is deleted or absent after recovery, the child becomes visible in the Projects catalog; its saved record survives and can be promoted or attached elsewhere. Per-project export and automatic backups remain scoped to individual workspaces, so export each test separately when moving a whole project outside the site. Whole-site backup includes all of them.

Attached tests enter Tasks with independent department/person assignment. Owners and authorized assigned team members can complete them, and owners can reopen them. Unassigned department work can be claimed under the existing team membership rules. Status changes use the project's existing revision and command receipt mechanism. No database migration or live record rewrite is needed.
