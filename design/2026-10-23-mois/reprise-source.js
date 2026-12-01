// This source is injected only by the isolated, read-only rehearsal server.
window.SpherierReprise=Object.freeze({
  readOnly:true,
  async load(reference){
    document.querySelector('.review strong').textContent='Mon suivi · Reprise d’un ancien compte';
    document.querySelector('.review-top p span').textContent='Lecture seule · Données fictives';
    document.querySelector('.page-footer>span').textContent='Compte fictif servi par le serveur local.';
    const uuid=document.documentElement.dataset.repriseMember;
    if(!uuid)throw Error('Compte de reprise manquant.');
    const response=await fetch('/api/state?uuid='+encodeURIComponent(uuid),{cache:'no-store',signal:AbortSignal.timeout(15000)});
    if(!response.ok)throw Error('Lecture de l’ancienne sauvegarde impossible.');
    const projection=SpherierFollowupState.project(await response.json(),reference);
    const notice=document.createElement('p');notice.className='reprise-notice';notice.id='reprise-notice';
    notice.textContent='Vérification de reprise : réponses, priorités, notes et actions. Les sauvegardes et les bilans seront raccordés à l’étape suivante.';
    if(projection.unavailableCodes.length)notice.textContent+=' Des anciens codes ne figurent plus dans le référentiel. Leur contenu est conservé dans la sauvegarde d’origine.';
    document.querySelector('#followup-intro').after(notice);
    return projection.state;
  },
});
