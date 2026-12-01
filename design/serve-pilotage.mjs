import {startReprisePreview} from './serve-reprise.mjs';
const instance=await startReprisePreview(Number(process.env.SPHERIER_PILOTAGE_PORT||49811),{editable:true,pilotage:true});
console.log(`Pilotage connecté local : ${instance.url}/suivi`);
