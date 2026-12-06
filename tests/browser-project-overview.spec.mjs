import {test,expect} from '@playwright/test';
test('project details saves grouped content, versions intent with reasons and keeps tools in the full-width stack',async({page,request,context})=>{
 const origin='http://127.0.0.1:4173',{cookie}=await(await request.post('/__test__/reset?engine=1')).json(),at=cookie.indexOf('=');await context.addCookies([{name:cookie.slice(0,at),value:cookie.slice(at+1),url:origin,httpOnly:true,sameSite:'Strict'}]);await page.goto('/project.html');await page.getByRole('button',{name:'New project',exact:true}).click();await page.getByLabel('Project name',{exact:true}).fill('Summary rebuild');await page.getByRole('button',{name:'Create project',exact:true}).click();await expect(page.getByRole('dialog')).not.toBeVisible();
 const details=page.locator('[data-section="summary-details"]'), toggle=details.locator(':scope > summary');
 await toggle.click();await details.getByRole('button',{name:'Edit description',exact:true}).click();let dialog=page.getByRole('dialog');await dialog.getByLabel('Short description (40 characters max)',{exact:true}).fill('Build a PCB');await dialog.getByLabel('Description',{exact:true}).fill('Learn by building.');await dialog.getByRole('checkbox',{name:'Electronics',exact:true}).check();await dialog.getByRole('checkbox',{name:'PCB Design',exact:true}).check();await dialog.getByRole('button',{name:'Save description',exact:true}).click();await expect(dialog).not.toBeVisible();await toggle.click();await expect(page.locator('[data-section="summary-description"]')).toContainText('Build a PCB');
 await details.getByRole('button',{name:'Record original intent',exact:true}).click();await dialog.getByLabel('What am I trying to accomplish?',{exact:true}).fill('Original goal');await dialog.getByRole('button',{name:'Record original intent',exact:true}).click();await expect(dialog).not.toBeVisible();await toggle.click();await page.getByRole('button',{name:'Edit original intent',exact:true}).click();await dialog.getByLabel('What am I trying to accomplish?',{exact:true}).fill('Revised goal');await expect(dialog.getByLabel('Reason for this change',{exact:true})).toHaveAttribute('required','');await dialog.getByLabel('Reason for this change',{exact:true}).fill('The first experiment changed the plan');await dialog.getByRole('button',{name:'Save intent changes',exact:true}).click();await expect(dialog).not.toBeVisible();await toggle.click();await page.locator('[data-section="intent-versions"] > summary').click();await expect(page.locator('[data-section="intent-versions"]')).toContainText('Original goal');await expect(page.locator('[data-section="intent-versions"]')).toContainText('Revised goal');await expect(page.locator('[data-section="intent-versions"]')).toContainText('The first experiment changed the plan');
 const milestones=page.locator('[data-section="project-build-test-log"]'), milestoneHeader=milestones.locator(':scope > summary');
 await milestoneHeader.getByRole('button',{name:'Add log entry',exact:true}).click();
 await dialog.getByLabel('Title',{exact:true}).fill('Prototype passed');
 await dialog.getByLabel('Date',{exact:true}).fill('2026-12-01');
 await dialog.getByRole('heading',{name:'Prototype experiment',exact:true}).click();
 await dialog.getByLabel('What we learned',{exact:true}).fill('Use the shorter bracket.');
 const flag=dialog.getByRole('checkbox',{name:'Needs attention',exact:true}), description=dialog.getByLabel('Needs attention description',{exact:true});
 await expect(description).toBeDisabled();await flag.check();await expect(description).toBeFocused();await description.fill('Repeat the test at operating speed.');
 await dialog.getByLabel('Attachments',{exact:true}).setInputFiles({name:'test-report.txt',mimeType:'text/plain',buffer:Buffer.from('Prototype report')});
 await dialog.getByRole('button',{name:'Upload attachments',exact:true}).click();await expect(dialog).toContainText('Attachments uploaded');
 await dialog.getByRole('button',{name:'Save entry',exact:true}).click();await expect(dialog).not.toBeVisible();
 await expect(milestones.getByRole('heading',{name:'Prototype passed',exact:true})).toBeVisible();
 const tree=page.getByRole('navigation',{name:'Feature tree',exact:true});
 await tree.getByRole('button',{name:'Needs attention (1)',exact:true}).click();
 await tree.getByRole('button',{name:'Repeat the test at operating speed.',exact:true}).click();
 await expect(milestones.getByRole('link',{name:'test-report.txt',exact:true})).toBeVisible();
 await milestones.getByRole('button',{name:'Edit Prototype passed',exact:true}).click();
 await expect(description).toHaveValue('Repeat the test at operating speed.');
 await expect(dialog.getByLabel('What we learned',{exact:true})).toHaveValue('Use the shorter bracket.');
 await dialog.getByLabel('Date',{exact:true}).fill('2026-12-02');
 await dialog.getByLabel('Notes',{exact:true}).fill('Retest scheduled.');await flag.uncheck();
 await expect(description).toBeDisabled();
 await dialog.getByRole('button',{name:'Save entry',exact:true}).click();await expect(dialog).not.toBeVisible();
 await expect(milestones).toContainText('Retest scheduled.');
 await expect(milestones.locator('.project-log-entry > summary time')).toHaveAttribute('datetime','2026-12-02');
 await expect(tree.getByRole('button',{name:'Needs attention (0)',exact:true})).toBeVisible();
 await expect(details).not.toContainText('Prototype passed');await toggle.click();
 await details.getByRole('button',{name:'Add entry',exact:true}).click();await dialog.getByLabel('Note',{exact:true}).fill('A project-level note');await dialog.getByRole('button',{name:'Save note',exact:true}).click();await expect(dialog).not.toBeVisible();await page.reload();await toggle.click();await expect(page.locator('[data-section="summary-notes"]')).toContainText('A project-level note');for(const role of ['summary-cost','summary-bom','summary-tools'])await page.locator('[data-section="'+role+'"] > summary').click();await page.screenshot({path:'/tmp/rebuilt-project-summary.png',fullPage:true});
});

// These workflows exercise the existing working page, now named Details.
test.beforeEach(async ({page}) => { await page.addInitScript(() => localStorage.setItem("bs-project-home-view", "details")); });
