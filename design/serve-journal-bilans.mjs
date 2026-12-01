import {startReprisePreview} from './serve-reprise.mjs';
const instance=await startReprisePreview(Number(process.env.SPHERIER_TIMELINE_PORT||49814),{editable:true,pilotage:true,journal:true,bilans:true,timeline:true});
console.log(`Journal et bilans · compte fictif : ${instance.url}/suivi?vue=journal`);
