import {startReprisePreview} from './serve-reprise.mjs';
const instance=await startReprisePreview(Number(process.env.SPHERIER_BILANS_PORT||49813),{editable:true,pilotage:true,journal:true,bilans:true});
console.log(`Bilans datés · compte fictif : ${instance.url}/suivi`);
