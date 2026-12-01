// Returned as an error so the deployed legacy UI keeps its draft. Never return a
// success or a redirect here: its success callback removes local note drafts.
const headers={'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'};
function updateRequired(){
  return {statusCode:428,headers,body:JSON.stringify({
    code:'client_update_required',
    erreur:'Une nouvelle version est disponible. Tes sauvegardes sont conservées. Ouvre ton lien personnel dans un nouvel onglet et vérifie tes derniers changements avant de fermer cette page.',
  })};
}
module.exports={updateRequired};
