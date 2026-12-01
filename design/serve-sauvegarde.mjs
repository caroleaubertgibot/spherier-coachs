import {startReprisePreview} from './serve-reprise.mjs';
const instance=await startReprisePreview(Number(process.env.SPHERIER_SAVE_PORT||49810),{editable:true});
console.log(`Notes et actions, compte fictif : ${instance.url}/suivi`);
