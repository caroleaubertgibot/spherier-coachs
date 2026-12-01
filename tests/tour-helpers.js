// The historical engine suites isolate their feature from the onboarding dialog.
// The journey and tour suites keep the real scripts and exercise the actual UI.
function withoutTour(html) {
  return html.replace(/<script[^>]*src="\/spherier-tour(?:-assessment)?\.js"[^>]*><\/script>/g, '')
    .replace(/<link[^>]*href="\/spherier-tour\.css"[^>]*>/g, '');
}
async function dismissTour(page) {
  await page.locator('.tour-launch').waitFor({state:'attached'});
  const later=page.getByRole('button',{name:'Plus tard',exact:true});
  if(await later.isVisible())await later.click();
}
module.exports={withoutTour,dismissTour};
