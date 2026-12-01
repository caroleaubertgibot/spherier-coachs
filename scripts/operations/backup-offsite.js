'use strict';

// Dedicated encrypted backup destination. Check is local; publish is explicit.
// Neither database credentials nor member data are ever needed by this tool.
const fs=require('node:fs'),fsp=fs.promises,path=require('node:path'),os=require('node:os');
const {createHash,randomUUID}=require('node:crypto');
const {command,TARGET}=require('./backup-members');
const REPOSITORY='tomargIA/spherier-coachs-backup';
const HOST='github.com',REPO_ARG=HOST+'/'+REPOSITORY;
const SHA=/^[a-f0-9]{64}$/;
const fail=code=>{throw Object.assign(new Error(code),{safeCode:code});};
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const date=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}T/.test(value)&&Number.isFinite(Date.parse(value));
const encode=value=>JSON.stringify(value,null,2)+'\n';
const safeCode=error=>/^[a-z][a-z0-9_]*$/.test(error?.safeCode||'')?error.safeCode:'offsite_failed';
function safeEnvironment(env){return Object.fromEntries(['PATH','HOME','TMPDIR','SYSTEMROOT'].filter(key=>env[key]).map(key=>[key,env[key]]));}
function githubEnvironment(env){return {...safeEnvironment(env),...Object.fromEntries(['GH_TOKEN','GITHUB_TOKEN','GH_CONFIG_DIR'].filter(key=>env[key]).map(key=>[key,env[key]])),GH_HOST:HOST,GH_PROMPT_DISABLED:'1',GH_PAGER:'cat',GIT_TERMINAL_PROMPT:'0'};}
async function fileHash(file){const hash=createHash('sha256');for await(const chunk of fs.createReadStream(file))hash.update(chunk);return hash.digest('hex');}
async function privateFile(file){
  const stat=await fsp.lstat(file),directory=path.dirname(file),parent=await fsp.lstat(directory);
  if(!stat.isFile()||stat.isSymbolicLink()||(stat.mode&0o077)!==0||!parent.isDirectory()||parent.isSymbolicLink()||(parent.mode&0o077)!==0||await fsp.realpath(file)!==file)fail('private_backup_file_required');
  return stat;
}
function sanitizeReceipt(receipt){
  if(receipt?.format!==2||receipt.projectRef!==TARGET.projectRef||receipt.environmentId!==TARGET.environmentId)fail('backup_identity_mismatch');
  if(receipt.localBackupVerified!==true||receipt.schemaVerified!==true||receipt.databaseModified!==false||!date(receipt.createdAt)||!date(receipt.restoredAt)||receipt.cipher!=='GPG-AES256')fail('verified_local_backup_required');
  if(['dumpSha256','encryptedSha256','payloadSha256'].some(key=>!SHA.test(receipt[key]||'')))fail('backup_hashes_required');
  return {format:'spherier-encrypted-backup-receipt-v1',projectRef:TARGET.projectRef,environmentId:TARGET.environmentId,
    createdAt:receipt.createdAt,restoredAt:receipt.restoredAt,dumpSha256:receipt.dumpSha256,payloadSha256:receipt.payloadSha256,
    encryptedSha256:receipt.encryptedSha256,cipher:'GPG-AES256',localBackupVerified:true,schemaVerified:true,databaseModified:false};
}
function namesFor(receipt){
  const day=new Date(receipt.createdAt).toISOString().slice(0,10),suffix=day+'-'+receipt.encryptedSha256;
  return {tag:'db-pyxis-'+suffix,archive:'spherier-pyxis-'+suffix+'.tar.gpg',receipt:'spherier-pyxis-'+suffix+'.receipt.json',
    title:'Sauvegarde Sphérier Pyxis '+day,
    body:'Sauvegarde chiffrée du Sphérier membres.\n\nSHA-256 chiffré : '+receipt.encryptedSha256+'\nRestauration locale des données et du schéma vérifiée. La clé de déchiffrement reste séparée.'};
}
async function loadArchive(archive){
  if(typeof archive!=='string'||!path.isAbsolute(archive)||path.normalize(archive)!==archive||!archive.endsWith('.tar.gpg'))fail('encrypted_archive_required');
  const stat=await privateFile(archive);if(!Number.isSafeInteger(stat.size)||stat.size<=0)fail('encrypted_archive_empty');
  const receiptPath=archive+'.json',receiptStat=await privateFile(receiptPath);
  if(receiptStat.size>2*1024*1024)fail('backup_receipt_too_large');
  let original;try{original=JSON.parse(await fsp.readFile(receiptPath,'utf8'));}catch{fail('backup_receipt_invalid');}
  const receipt=sanitizeReceipt(original);
  if(await fileHash(archive)!==receipt.encryptedSha256)fail('encrypted_backup_hash_mismatch');
  const receiptBytes=Buffer.from(encode(receipt)),names=namesFor(receipt);
  return {archive,size:stat.size,receipt,receiptBytes,receiptSha256:sha(receiptBytes),names};
}
async function check({archive}={}){
  const loaded=await loadArchive(archive);
  return {ok:true,mode:'check',connectsToGithub:false,uploads:false,localReceiptVerified:true,encryptedFileSha256Verified:true,
    offsiteCopyVerified:false,repository:REPOSITORY,tag:loaded.names.tag,encryptedSha256:loaded.receipt.encryptedSha256};
}
function parseJson(text){try{return JSON.parse(text);}catch{fail('github_response_invalid');}}
function validateRelease(release,loaded,{complete=false}={}){
  if(!release||!Number.isSafeInteger(release.id)||release.id<=0||release.tag_name!==loaded.names.tag||release.name!==loaded.names.title||release.body!==loaded.names.body||typeof release.draft!=='boolean'||release.prerelease!==false||!Array.isArray(release.assets))fail('release_collision');
  const expected=new Map([[loaded.names.archive,loaded.size],[loaded.names.receipt,loaded.receiptBytes.length]]),seen=new Set();
  for(const asset of release.assets){
    if(!asset||!expected.has(asset.name)||seen.has(asset.name)||!Number.isSafeInteger(asset.id)||asset.id<=0||asset.state!=='uploaded'||asset.size!==expected.get(asset.name))fail('release_asset_collision');
    seen.add(asset.name);
  }
  if((complete||!release.draft)&&seen.size!==2)fail('release_incomplete');
  return release;
}
function proofCore(loaded){return {format:'spherier-offsite-verification-v1',repository:REPOSITORY,tag:loaded.names.tag,
  projectRef:TARGET.projectRef,environmentId:TARGET.environmentId,dumpSha256:loaded.receipt.dumpSha256,payloadSha256:loaded.receipt.payloadSha256,
  encryptedSha256:loaded.receipt.encryptedSha256,receiptSha256:loaded.receiptSha256,repositoryPrivate:true,offsiteCopyVerified:true,offsiteDecryptionVerified:true};}
async function validateExistingProof(file,core){
  try{
    await privateFile(file);const saved=JSON.parse(await fsp.readFile(file,'utf8'));
    if(!date(saved.checkedAt)||Object.entries(core).some(([key,value])=>saved[key]!==value))fail('offsite_proof_collision');
    return true;
  }catch(error){if(error.code==='ENOENT')return false;if(error.safeCode)throw error;fail('offsite_proof_invalid');}
}
async function publish({archive,repository=REPOSITORY,env=process.env,run=command,wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))}={}){
  if(repository!==REPOSITORY)fail('offsite_repository_forbidden');
  const loaded=await loadArchive(archive),passphrase=env.SPHERIER_BACKUP_PASSPHRASE;
  if(typeof passphrase!=='string'||passphrase.length<16||/[\r\n\0]/.test(passphrase))fail('offsite_passphrase_required');
  const core=proofCore(loaded),proofFile=archive+'.offsite.json';
  await validateExistingProof(proofFile,core);
  const work=await fsp.mkdtemp(path.join(process.platform==='darwin'?'/private/tmp':os.tmpdir(),'sp-offsite-'));
  await fsp.chmod(work,0o700);
  const gpgHome=path.join(work,'gpg');await fsp.mkdir(gpgHome,{mode:0o700});
  let phase='verify_local_cipher',releaseCreated=false,uploadedAssets=0;
  const gh=(args,options={})=>run('gh',args,{env:githubEnvironment(env),timeoutMs:30000,maxBytes:2*1024*1024,...options});
  const headers=['-H','Cache-Control: no-cache','-H','Pragma: no-cache'];
  const api=async endpoint=>parseJson(await gh(['api','--hostname',HOST,'--method','GET',...headers,
    endpoint+(endpoint.includes('?')?'&':'?')+'spherier_check='+randomUUID()]));
  const mutate=async(method,endpoint,payload,label)=>{
    const file=path.join(work,label+'.json');await fsp.writeFile(file,JSON.stringify(payload),{mode:0o600,flag:'wx'});
    return parseJson(await gh(['api','--hostname',HOST,'--method',method,...headers,'--input',file,endpoint],{timeoutMs:60000}));
  };
  const verifyRepository=async()=>{
    const repo=await api('repos/'+REPOSITORY);
    if(repo.full_name!==REPOSITORY||repo.private!==true||repo.visibility!=='private'||repo.archived===true||repo.disabled===true)fail('private_repository_required');
  };
  const readRelease=async(id,{complete=false,published=false}={})=>{
    for(let attempt=0;attempt<3;attempt++){
      const release=await api('repos/'+REPOSITORY+'/releases/'+id);
      if(release?.id!==id)fail('release_collision');
      try{validateRelease(release,loaded,{complete});}
      catch(error){
        // A post-upload GET can briefly lag behind its successful mutation.
        // Retry only an otherwise coherent incomplete view; never a collision.
        if(error.safeCode==='release_incomplete'&&attempt<2){await wait(250*(attempt+1));continue;}
        throw error;
      }
      if(published&&release.draft){if(attempt<2){await wait(250*(attempt+1));continue;}fail('published_release_changed');}
      return release;
    }
  };
  const findRelease=async()=>{
    // The REST endpoint by tag omits drafts; global lists can lag after creation.
    // GraphQL resolves exactly this tag, including drafts, without reading others.
    const query='query($owner: String!, $name: String!, $tag: String!) { repository(owner: $owner, name: $name) { nameWithOwner isPrivate release(tagName: $tag) { databaseId tagName isDraft } } }';
    const result=parseJson(await gh(['api','graphql','--hostname',HOST,...headers,'-f','query='+query,
      '-F','owner=tomargIA','-F','name=spherier-coachs-backup','-F','tag='+loaded.names.tag]));
    if(result.errors?.length)fail('github_response_invalid');
    const repo=result.data?.repository;
    if(repo?.nameWithOwner!==REPOSITORY||repo.isPrivate!==true)fail('private_repository_required');
    if(repo.release===null)return null;
    if(!repo.release||!Number.isSafeInteger(repo.release.databaseId)||repo.release.databaseId<=0||repo.release.tagName!==loaded.names.tag||typeof repo.release.isDraft!=='boolean')fail('release_collision');
    return readRelease(repo.release.databaseId);
  };
  const decrypt=async(cipher,output)=>{
    await fsp.writeFile(output,'',{flag:'wx',mode:0o600});
    const status=await run('gpg',['--no-options','--homedir',gpgHome,'--batch','--yes','--pinentry-mode','loopback','--no-symkey-cache','--passphrase-fd','3','--status-fd','1','--decrypt','--output',output,cipher],
      {env:safeEnvironment(env),passphrase,timeoutMs:120000,maxBytes:128*1024});
    if(!/\[GNUPG:\] DECRYPTION_INFO \d+ 9(?:\s|$)/.test(status)||!/\[GNUPG:\] DECRYPTION_OKAY(?:\s|$)/.test(status))fail('encrypted_payload_not_confirmed');
    if(await fileHash(output)!==loaded.receipt.payloadSha256)fail('offsite_payload_hash_mismatch');
    await fsp.rm(output);
  };
  const downloadAndVerify=async(release,label)=>{
    const directory=path.join(work,label);await fsp.mkdir(directory,{mode:0o700});
    for(const asset of release.assets){
      await gh(['release','download',loaded.names.tag,'--repo',REPO_ARG,'--pattern',asset.name,'--dir',directory],{timeoutMs:180000,maxBytes:64000});
      const file=path.join(directory,asset.name),stat=await fsp.lstat(file);
      if(!stat.isFile()||stat.isSymbolicLink())fail('downloaded_asset_invalid');
      await fsp.chmod(file,0o600);
      const expected=asset.name===loaded.names.archive?loaded.receipt.encryptedSha256:loaded.receiptSha256;
      if(await fileHash(file)!==expected)fail('downloaded_asset_hash_mismatch');
      if(asset.name===loaded.names.archive)await decrypt(file,path.join(directory,'verified.tar'));
    }
  };
  try{
    const staged=path.join(work,loaded.names.archive),receiptFile=path.join(work,loaded.names.receipt);
    await fsp.copyFile(archive,staged,fs.constants.COPYFILE_EXCL);await fsp.chmod(staged,0o600);
    if(await fileHash(staged)!==loaded.receipt.encryptedSha256)fail('encrypted_backup_changed');
    await fsp.writeFile(receiptFile,loaded.receiptBytes,{flag:'wx',mode:0o600});
    // Confirm real AES-256 encryption before any upload, not just a .gpg suffix.
    await decrypt(staged,path.join(work,'verified-local.tar'));
    phase='verify_repository';await verifyRepository();
    phase='inspect_release';let release=await findRelease();
    if(!release){
      phase='create_draft';await verifyRepository();
      release=validateRelease(await mutate('POST','repos/'+REPOSITORY+'/releases',{
        tag_name:loaded.names.tag,name:loaded.names.title,body:loaded.names.body,draft:true,prerelease:false,make_latest:'false',
      },'create-release'),loaded);
      if(!release.draft||release.assets.length)fail('created_release_invalid');
      // The POST response is authoritative and supplies the new immutable ID.
      // Do not immediately look for it in an eventually consistent global list.
      releaseCreated=true;
    }
    // Existing parts must match before completing an interrupted draft.
    const existing=new Set(release.assets.map(a=>a.name)),missing=[loaded.names.archive,loaded.names.receipt].filter(name=>!existing.has(name));
    if(missing.length){
      phase='verify_existing_assets';await downloadAndVerify(release,'existing');
      phase='upload_encrypted_assets';await verifyRepository();
      await gh(['release','upload',loaded.names.tag,...missing.map(name=>path.join(work,name)),'--repo',REPO_ARG],{timeoutMs:180000,maxBytes:64000});
      uploadedAssets=missing.length;
    }
    phase='verify_download';
    release=await readRelease(release.id,{complete:true});
    await downloadAndVerify(release,'final');await verifyRepository();
    const assetIds=release.assets.map(a=>a.id).sort((a,b)=>a-b).join(',');
    if(release.draft){
      phase='publish_verified_release';await verifyRepository();
      const published=validateRelease(await mutate('PATCH','repos/'+REPOSITORY+'/releases/'+release.id,{draft:false,make_latest:'false'},'publish-release'),loaded,{complete:true});
      if(published.id!==release.id||published.draft||published.assets.map(a=>a.id).sort((a,b)=>a-b).join(',')!==assetIds)fail('published_release_changed');
    }
    phase='verify_published_release';
    release=await readRelease(release.id,{complete:true,published:true});
    if(release.draft||release.assets.map(a=>a.id).sort((a,b)=>a-b).join(',')!==assetIds)fail('published_release_changed');
    await verifyRepository();
    phase='save_local_proof';
    if(!await validateExistingProof(proofFile,core)){
      try{await fsp.writeFile(proofFile,encode({...core,checkedAt:new Date().toISOString()}),{mode:0o600,flag:'wx'});}
      catch(error){if(error.code!=='EEXIST')throw error;await validateExistingProof(proofFile,core);}
    }
    return {ok:true,mode:'publish',repository:REPOSITORY,tag:loaded.names.tag,releaseUrl:'https://github.com/'+REPOSITORY+'/releases/tag/'+loaded.names.tag,
      releaseCreated,uploadedAssets,offsiteCopyVerified:true,offsiteDecryptionVerified:true,encryptedSha256:loaded.receipt.encryptedSha256,proofSaved:true};
  }catch(error){throw Object.assign(new Error(safeCode(error)),{safeCode:safeCode(error),phase});}
  finally{
    await run('gpgconf',['--homedir',gpgHome,'--kill','all'],{env:safeEnvironment(env),timeoutMs:5000,maxBytes:64000}).catch(()=>{});
    try{await fsp.rm(work,{recursive:true,force:true});}catch{throw Object.assign(new Error('offsite_cleanup_failed'),{safeCode:'offsite_cleanup_failed',phase:'cleanup'});}
  }
}
function parseArgs(args){
  let mode='check',rest=args;if(['check','publish'].includes(args[0])){mode=args[0];rest=args.slice(1);}
  if(rest.length!==2||rest[0]!=='--archive')fail('offsite_arguments_invalid');return {mode,archive:rest[1]};
}
async function main(args=process.argv.slice(2)){
  const options=parseArgs(args),result=options.mode==='publish'?await publish(options):await check(options);
  process.stdout.write(JSON.stringify(result)+'\n');
}
if(require.main===module)main().catch(error=>{process.stderr.write(JSON.stringify({ok:false,phase:error.phase||'configuration',code:safeCode(error)})+'\n');process.exitCode=1;});
module.exports={REPOSITORY,loadArchive,sanitizeReceipt,namesFor,check,publish,parseArgs,validateRelease};
