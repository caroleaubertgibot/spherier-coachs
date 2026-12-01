'use strict';
const {createSourceGate,reply}=require('./runtime');
function wrap({name,client,config,handler}){
 const gate=config?.archiveRouting
  ?require('./archive-routing').createArchiveSourceGate({config})
  :createSourceGate({client,config});
 return async(event,context)=>{
  if(name==='member-route'){
   if(event.httpMethod!=='GET')return reply(405,'method','Méthode non autorisée');
   return gate(event);
  }
  const personal=['state','snapshot','note','history','journal','timeline','tour'].includes(name);
  if(personal){
   const refusal=await gate(event,{write:true});if(refusal)return refusal;
  }
  try{
   const result=await handler(event,context);
   // The database barrier can close after the first HTTP check, while a slow
   // request is still running. Preserve the explicit 428 in that race too.
   if(personal&&result.statusCode>=400)return await gate(event,{write:true})||result;
   return result;
  }catch(error){
   if(personal){const refusal=await gate(event,{write:true});if(refusal)return refusal;}
   throw error;
  }
 };
}
module.exports={wrap};
