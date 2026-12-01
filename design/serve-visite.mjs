import {startJourney,member} from './serve-parcours.mjs';
const fixture=await startJourney(Number(process.env.SPHERIER_TOUR_PORT||49821),{tourPreview:true});
console.log(`Visite guidée, données fictives : ${fixture.url}/?c=${member}&vue=spherier`);
process.on('SIGINT',()=>fixture.server.close(()=>process.exit(0)));
