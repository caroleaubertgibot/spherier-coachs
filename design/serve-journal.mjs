import {startReprisePreview} from './serve-reprise.mjs';
const instance=await startReprisePreview(Number(process.env.SPHERIER_JOURNAL_PORT||49812),{editable:true,pilotage:true,journal:true});
console.log(`Journal connecté local : ${instance.url}/suivi?vue=journal`);
