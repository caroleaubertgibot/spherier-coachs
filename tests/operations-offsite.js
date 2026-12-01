'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {createHash,randomUUID}=require('node:crypto');
const {REPOSITORY,loadArchive,check,publish,parseArgs,sanitizeReceipt}=require('../scripts/operations/backup-offsite');
const {TARGET,command}=require('../scripts/operations/backup-members');
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const magic=Buffer.from('FAKE-ENCRYPTED-AES256\n'),privateText='PRIVATE_MEMBER_NOTE_DO_NOT_PUBLISH',memberId=randomUUID();
const env={PATH:process.env.PATH,HOME:process.env.HOME,SPHERIER_BACKUP_PASSPHRASE:'FAKE_PASSPHRASE_FOR_TESTS_ONLY',SPHERIER_BACKUP_DATABASE_URL:'FAKE_DB_SECRET_MUST_NOT_LEAVE',GH_HOST:'evil.example'};
const root=fs.realpathSync(fs.mkdtempSync(path.join(process.platform==='darwin'?'/private/tmp':os.tmpdir(),'spherier-offsite-test-')));fs.chmodSync(root,0o700);
function archiveFixture(label){
  const file=path.join(root,label+'.tar.gpg'),payload=Buffer.from('FICTITIOUS TAR '+label+' '+privateText),cipher=Buffer.concat([magic,Buffer.from(payload.map(n=>n^0xa5))]);
  fs.writeFileSync(file,cipher,{mode:0o600});
  const receipt={format:2,projectRef:TARGET.projectRef,environmentId:TARGET.environmentId,createdAt:'2026-12-01T10:00:00.123Z',restoredAt:'2026-12-01T10:01:00.456Z',
    localBackupVerified:true,schemaVerified:true,databaseModified:false,cipher:'GPG-AES256',dumpSha256:sha(Buffer.from('dump '+label)),encryptedSha256:sha(cipher),payloadSha256:sha(payload),
    members:[{id:memberId,note:privateText}],secret:'FAKE_SECRET_MUST_NOT_LEAVE',archivePath:'/private/path/member-'+memberId};
  fs.writeFileSync(file+'.json',JSON.stringify(receipt),{mode:0o600});return {file,payload,cipher,receipt};
}
function commandsFixture({privateRepo=true,wrongRepo=false,tamperDownload=false,tamperDecrypt=false,partialUpload=false,editAcknowledgementLost=false,createAcknowledgementLost=false,staleUploadReads=0,stalePublishReads=0,rawFailure=false}={}){
  const calls=[],assetBytes=new Map();let release=null,nextAsset=1,failedPartial=false,failedEdit=false,failedCreate=false,uploadLag=0,publishLag=0;
  const fake={calls,assetBytes,get release(){return release;},set release(value){release=value;},set partialUpload(value){partialUpload=value;}};
  fake.run=async(binary,args,options={})=>{
    calls.push({binary,args,options});
    assert(!args.some(arg=>arg.includes(env.SPHERIER_BACKUP_PASSPHRASE)||arg.includes('FAKE_DB_SECRET')));
    assert(!Object.values(options.env||{}).includes(env.SPHERIER_BACKUP_PASSPHRASE));assert(!Object.values(options.env||{}).includes(env.SPHERIER_BACKUP_DATABASE_URL));
    assert(options.timeoutMs>0&&options.timeoutMs<=180000);assert(options.maxBytes>0&&options.maxBytes<=2*1024*1024);
    if(binary==='gpgconf')return '';
    if(rawFailure)throw Error(privateText+' '+env.SPHERIER_BACKUP_PASSPHRASE);
    if(binary==='gpg'){
      assert(args.includes('--no-options'));assert(args.includes('--no-symkey-cache'));
      assert.equal(args[args.indexOf('--passphrase-fd')+1],'3');assert.equal(args[args.indexOf('--status-fd')+1],'1');
      assert.equal(options.passphrase,env.SPHERIER_BACKUP_PASSPHRASE);
      const input=args.at(-1),output=args[args.indexOf('--output')+1],cipher=fs.readFileSync(input);
      assert.equal(fs.statSync(output).mode&0o777,0o600);
      if(!cipher.subarray(0,magic.length).equals(magic)){fs.writeFileSync(output,cipher);return '[GNUPG:] PLAINTEXT 62 0 plain\n';}
      const payload=Buffer.from(cipher.subarray(magic.length).map(n=>n^0xa5));
      fs.writeFileSync(output,tamperDecrypt&&input.includes('/final/')?Buffer.from('ALTERED'):payload);
      return '[GNUPG:] DECRYPTION_INFO 2 9 0\n[GNUPG:] DECRYPTION_OKAY\n[GNUPG:] END_DECRYPTION\n';
    }
    assert.equal(binary,'gh');assert.equal(options.env.GH_HOST,'github.com');
    if(args[0]==='api'){
      assert.equal(args[args.indexOf('--hostname')+1],'github.com');assert(args.includes('Cache-Control: no-cache'));
      if(args[1]==='graphql'){
        const tag=args.find(arg=>arg.startsWith('tag='))?.slice(4);assert(tag);
        return JSON.stringify({data:{repository:{nameWithOwner:REPOSITORY,isPrivate:true,release:release&&release.tag_name===tag?{databaseId:release.id,tagName:release.tag_name,isDraft:release.draft}:null}}});
      }
      const method=args[args.indexOf('--method')+1],rawEndpoint=args.at(-1),endpoint=rawEndpoint.split('?')[0];assert(endpoint.startsWith('repos/'+REPOSITORY));
      if(method==='POST'){
        assert.equal(endpoint,'repos/'+REPOSITORY+'/releases');assert.equal(release,null);
        const body=JSON.parse(fs.readFileSync(args[args.indexOf('--input')+1],'utf8'));
        assert.equal(body.draft,true);assert.equal(body.make_latest,'false');
        release={id:41,tag_name:body.tag_name,name:body.name,body:body.body,draft:true,prerelease:false,assets:[]};
        if(createAcknowledgementLost&&!failedCreate){failedCreate=true;throw Object.assign(Error('lost create acknowledgement'),{safeCode:'command_failed'});}
        return JSON.stringify(release);
      }
      if(method==='PATCH'){
        assert.equal(endpoint,'repos/'+REPOSITORY+'/releases/41');
        const body=JSON.parse(fs.readFileSync(args[args.indexOf('--input')+1],'utf8'));assert.deepEqual(body,{draft:false,make_latest:'false'});
        release.draft=false;publishLag=stalePublishReads;
        if(editAcknowledgementLost&&!failedEdit){failedEdit=true;throw Object.assign(Error('lost acknowledgement'),{safeCode:'command_failed'});}
        return JSON.stringify(release);
      }
      assert.equal(method,'GET');assert(rawEndpoint.includes('spherier_check='));
      if(endpoint==='repos/'+REPOSITORY)return JSON.stringify({full_name:wrongRepo?'other/private':REPOSITORY,private:privateRepo,visibility:privateRepo?'private':'public',archived:false,disabled:false});
      if(endpoint.endsWith('/releases/41')){
        if(uploadLag-->0)return JSON.stringify({...release,assets:[]});
        if(publishLag-->0)return JSON.stringify({...release,draft:true});
        return JSON.stringify(release);
      }
      throw Error('Unexpected mocked endpoint');
    }
    assert.equal(args[0],'release');assert.equal(args[args.indexOf('--repo')+1],'github.com/'+REPOSITORY);
    assert(!args.includes('--clobber'));assert(!args.includes('delete'));
    assert.equal(args[2],release.tag_name);
    if(args[1]==='upload'){
      for(const file of args.slice(3,args.indexOf('--repo'))){
        const name=path.basename(file),bytes=fs.readFileSync(file);assert(!release.assets.some(a=>a.name===name));
        if(name.endsWith('.tar.gpg'))assert(!bytes.includes(Buffer.from(privateText)));
        else{
          const text=bytes.toString('utf8');for(const denied of [memberId,privateText,'FAKE_SECRET','/private/path/','fingerprints'])assert(!text.includes(denied));
          assert.equal(JSON.parse(text).localBackupVerified,true);
        }
        release.assets.push({id:nextAsset++,name,size:bytes.length,state:'uploaded'});assetBytes.set(name,bytes);
        if(partialUpload&&!failedPartial){failedPartial=true;throw Object.assign(Error('interrupted'),{safeCode:'command_failed'});}
      }
      uploadLag=staleUploadReads;return '';
    }
    if(args[1]==='download'){
      const name=args[args.indexOf('--pattern')+1],directory=args[args.indexOf('--dir')+1],file=path.join(directory,name);
      assert.equal(fs.statSync(directory).mode&0o777,0o700);assert(!fs.existsSync(file));
      const bytes=Buffer.from(assetBytes.get(name));if(tamperDownload&&name.endsWith('.tar.gpg'))bytes[bytes.length-1]^=1;
      fs.writeFileSync(file,bytes);return '';
    }
    throw Error('Unexpected mocked gh command');
  };
  return fake;
}
function cleanWork(fake){
  const homes=fake.calls.filter(c=>c.binary==='gpg').map(c=>c.args[c.args.indexOf('--homedir')+1]);
  for(const home of homes)assert(!fs.existsSync(path.dirname(home)),'temporary plaintext was not removed');
  if(homes.length)assert(fake.calls.some(c=>c.binary==='gpgconf'));
}
const mutations=fake=>fake.calls.filter(c=>c.binary==='gh'&&(
  c.args[0]==='release'&&c.args[1]==='upload'||c.args[0]==='api'&&['POST','PATCH'].includes(c.args[c.args.indexOf('--method')+1])));
(async()=>{
  assert.deepEqual(parseArgs(['--archive','/x.tar.gpg']),{mode:'check',archive:'/x.tar.gpg'});
  assert.deepEqual(parseArgs(['check','--archive','/x.tar.gpg']),{mode:'check',archive:'/x.tar.gpg'});
  assert.equal(parseArgs(['publish','--archive','/x.tar.gpg']).mode,'publish');
  for(const args of [[],['publish'],['publish','--archive','/x','--repo','other'],['run','--archive','/x']])assert.throws(()=>parseArgs(args),/offsite_arguments_invalid/);
  const good=archiveFixture('good'),beforeReceipt=fs.readFileSync(good.file+'.json');
  const local=await check({archive:good.file});assert.equal(local.mode,'check');assert.equal(local.connectsToGithub,false);assert.equal(local.uploads,false);
  assert.equal(local.offsiteCopyVerified,false);assert.equal(local.repository,REPOSITORY);
  for(const [field,value,code] of [['projectRef','x'.repeat(20),'backup_identity'],['environmentId',randomUUID(),'backup_identity'],['format',1,'backup_identity'],['localBackupVerified',false,'verified_local'],['schemaVerified',false,'verified_local'],['databaseModified',true,'verified_local'],['restoredAt',null,'verified_local'],['dumpSha256',null,'backup_hashes'],['payloadSha256',null,'backup_hashes']])assert.throws(()=>sanitizeReceipt({...good.receipt,[field]:value}),new RegExp(code));
  const forbidden=commandsFixture();
  await assert.rejects(publish({archive:good.file,repository:'other/private',env,run:forbidden.run}),/offsite_repository_forbidden/);assert.equal(forbidden.calls.length,0);
  await assert.rejects(publish({archive:good.file,env:{...env,SPHERIER_BACKUP_PASSPHRASE:''},run:forbidden.run}),/offsite_passphrase_required/);assert.equal(forbidden.calls.length,0);
  fs.chmodSync(good.file,0o644);await assert.rejects(check({archive:good.file}),/private_backup_file_required/);fs.chmodSync(good.file,0o600);
  const altered=archiveFixture('altered');fs.appendFileSync(altered.file,'x');await assert.rejects(check({archive:altered.file}),/encrypted_backup_hash_mismatch/);
  await assert.rejects(check({archive:'relative.tar.gpg'}),/encrypted_archive_required/);
  const symlink=path.join(root,'link.tar.gpg');fs.symlinkSync(good.file,symlink);await assert.rejects(check({archive:symlink}),/private_backup_file_required/);

  const successful=commandsFixture();
  const result=await publish({archive:good.file,env,run:successful.run});
  assert.equal(result.offsiteCopyVerified,true);assert.equal(result.offsiteDecryptionVerified,true);assert.equal(result.uploadedAssets,2);assert.equal(successful.release.draft,false);
  assert.equal(fs.statSync(good.file+'.offsite.json').mode&0o777,0o600);
  assert.equal(successful.release.assets.length,2);assert.equal(successful.release.tag_name,local.tag);
  assert.deepEqual(fs.readFileSync(good.file+'.json'),beforeReceipt);assert.deepEqual(fs.readFileSync(good.file),good.cipher);
  for(const secret of [privateText,memberId,env.SPHERIER_BACKUP_PASSPHRASE,'FAKE_DB_SECRET'])assert(!JSON.stringify(result).includes(secret));
  cleanWork(successful);
  const firstWrites=mutations(successful).length,proof=fs.readFileSync(good.file+'.offsite.json');
  const repeated=await publish({archive:good.file,env,run:successful.run});assert.equal(repeated.releaseCreated,false);assert.equal(repeated.uploadedAssets,0);
  assert.equal(mutations(successful).length,firstWrites);assert.deepEqual(fs.readFileSync(good.file+'.offsite.json'),proof);cleanWork(successful);

  for(const [name,settings,code] of [
    ['public',{privateRepo:false},'private_repository_required'],['wrong-repo',{wrongRepo:true},'private_repository_required'],
    ['download',{tamperDownload:true},'downloaded_asset_hash_mismatch'],['decrypt',{tamperDecrypt:true},'offsite_payload_hash_mismatch'],['raw-error',{rawFailure:true},'offsite_failed'],
  ]){
    const fixture=archiveFixture(name),fake=commandsFixture(settings);
    await assert.rejects(publish({archive:fixture.file,env,run:fake.run}),error=>error.safeCode===code&&!String(error).includes(privateText)&&!String(error).includes(env.SPHERIER_BACKUP_PASSPHRASE));
    assert(!fs.existsSync(fixture.file+'.offsite.json'));cleanWork(fake);
    if(settings.privateRepo===false||settings.wrongRepo)assert.equal(mutations(fake).length,0);
  }
  const plain=archiveFixture('plaintext');fs.writeFileSync(plain.file,plain.payload);
  fs.writeFileSync(plain.file+'.json',JSON.stringify({...plain.receipt,encryptedSha256:sha(plain.payload)}));
  const plainCommands=commandsFixture();await assert.rejects(publish({archive:plain.file,env,run:plainCommands.run}),/encrypted_payload_not_confirmed/);
  assert(!plainCommands.calls.some(c=>c.binary==='gh'));cleanWork(plainCommands);

  // Interrupted uploads remain drafts. Existing assets are verified and retained.
  const interrupted=archiveFixture('interrupted'),partial=commandsFixture({partialUpload:true});
  await assert.rejects(publish({archive:interrupted.file,env,run:partial.run}),/command_failed/);assert.equal(partial.release.draft,true);assert.equal(partial.release.assets.length,1);cleanWork(partial);
  const firstId=partial.release.assets[0].id;
  const resumed=await publish({archive:interrupted.file,env,run:partial.run});assert.equal(resumed.uploadedAssets,1);assert.equal(resumed.releaseCreated,false);
  assert.equal(partial.release.assets[0].id,firstId);assert.equal(partial.release.draft,false);cleanWork(partial);
  const lost=archiveFixture('lost-ack'),lostCommands=commandsFixture({editAcknowledgementLost:true});
  await assert.rejects(publish({archive:lost.file,env,run:lostCommands.run}),/command_failed/);assert.equal(lostCommands.release.draft,false);cleanWork(lostCommands);
  const afterLostWrites=mutations(lostCommands).length;await publish({archive:lost.file,env,run:lostCommands.run});assert.equal(mutations(lostCommands).length,afterLostWrites);cleanWork(lostCommands);

  // A created draft can be absent from global lists or the REST-by-tag endpoint.
  // Resume it by targeted GraphQL lookup and its ID, without another creation.
  const createLost=archiveFixture('create-lost-ack'),createCommands=commandsFixture({createAcknowledgementLost:true});
  await assert.rejects(publish({archive:createLost.file,env,run:createCommands.run}),/command_failed/);
  assert.equal(createCommands.release.draft,true);assert.equal(createCommands.release.assets.length,0);cleanWork(createCommands);
  const createResumed=await publish({archive:createLost.file,env,run:createCommands.run});
  assert.equal(createResumed.releaseCreated,false);assert.equal(createResumed.uploadedAssets,2);
  assert.equal(createCommands.calls.filter(c=>c.binary==='gh'&&c.args[0]==='api'&&c.args[c.args.indexOf('--method')+1]==='POST').length,1);cleanWork(createCommands);
  // Post-mutation GETs are cache-busted, bounded, and do not repeat mutations.
  const lagged=archiveFixture('lagged-reads'),lagCommands=commandsFixture({staleUploadReads:2,stalePublishReads:2}),waits=[];
  await publish({archive:lagged.file,env,run:lagCommands.run,wait:async ms=>waits.push(ms)});
  assert.deepEqual(waits,[250,500,250,500]);assert.equal(mutations(lagCommands).length,3);cleanWork(lagCommands);
  const getEndpoints=lagCommands.calls.filter(c=>c.binary==='gh'&&c.args[0]==='api'&&c.args[c.args.indexOf('--method')+1]==='GET').map(c=>c.args.at(-1));
  assert.equal(new Set(getEndpoints).size,getEndpoints.length);
  assert(lagCommands.calls.every(c=>!c.args.some(arg=>arg.includes('per_page=')||arg.includes('/releases/tags/'))));
  const stuck=archiveFixture('stuck-read'),stuckCommands=commandsFixture({staleUploadReads:10}),stuckWaits=[];
  await assert.rejects(publish({archive:stuck.file,env,run:stuckCommands.run,wait:async ms=>stuckWaits.push(ms)}),/release_incomplete/);
  assert.deepEqual(stuckWaits,[250,500]);assert.equal(stuckCommands.release.draft,true);assert.equal(mutations(stuckCommands).length,2);cleanWork(stuckCommands);

  for(const kind of ['body','asset','bytes']){
    const fixture=archiveFixture('collision-'+kind),fake=commandsFixture({partialUpload:true});
    await assert.rejects(publish({archive:fixture.file,env,run:fake.run}),/command_failed/);
    if(kind==='body')fake.release.body='Someone else owns this release';
    if(kind==='asset')fake.release.assets[0].name='unexpected.tar.gpg';
    if(kind==='bytes'){const b=Buffer.from(fake.assetBytes.get(fake.release.assets[0].name));b[b.length-1]^=1;fake.assetBytes.set(fake.release.assets[0].name,b);}
    const writes=mutations(fake).length;
    await assert.rejects(publish({archive:fixture.file,env,run:fake.run}),new RegExp(kind==='bytes'?'downloaded_asset_hash_mismatch':'release_.*collision'));
    assert.equal(mutations(fake).length,writes);cleanWork(fake);
  }
  const proofCollision=archiveFixture('proof-collision'),proofCommands=commandsFixture();
  fs.writeFileSync(proofCollision.file+'.offsite.json',JSON.stringify({checkedAt:new Date().toISOString(),repository:'other/repo'}),{mode:0o600});
  await assert.rejects(publish({archive:proofCollision.file,env,run:proofCommands.run}),/offsite_proof_collision/);assert.equal(proofCommands.calls.length,0);
  // Shared command helper bounds time/output and never includes raw stderr.
  await assert.rejects(command(process.execPath,['-e','process.stderr.write("PRIVATE_TEST_ERROR");process.exit(1)']),e=>e.safeCode==='command_failed'&&!String(e).includes('PRIVATE_TEST_ERROR'));
  await assert.rejects(command(process.execPath,['-e','setTimeout(()=>{},10000)'],{timeoutMs:20}),/command_timeout/);
  await assert.rejects(command(process.execPath,['-e','process.stdout.write("x".repeat(100000))'],{maxBytes:1000}),/command_output_limit/);
  console.log('operations-offsite: contrôle local, dépôt privé borné, chiffrement confirmé, reçu filtré, téléchargement/déchiffrement, résolution ciblée des brouillons, ID de création, relectures fraîches bornées, collisions, reprises idempotentes et nettoyage privé OK');
})().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>fs.rmSync(root,{recursive:true,force:true}));
