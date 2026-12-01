import {startReprisePreview} from './serve-reprise.mjs';
const instance=await startReprisePreview(Number(process.env.SPHERIER_BILAN_PROGRESS_PORT||49815),{editable:true,pilotage:true,journal:true,bilans:true,timeline:true,progress:true});
console.log(`Progrès des trois derniers mois · compte fictif : ${instance.url}/suivi`);
