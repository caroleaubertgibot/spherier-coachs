import {startJourney,member} from './serve-parcours.mjs';
const fixture=await startJourney(Number(process.env.SPHERIER_RELEASE_PORT||49817),{releasePreview:true});
console.log(`Proposition d’encart, compte fictif : ${fixture.url}/suivi?c=${member}`);
process.on('SIGINT',()=>fixture.server.close(()=>process.exit(0)));
