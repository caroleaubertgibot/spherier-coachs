require('dotenv').config({quiet:true});
const Timeline=require('../../timeline');
const response=(statusCode,data)=>({statusCode,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'},body:JSON.stringify(data)});
exports.handler=async event=>{
  if(event.httpMethod!=='GET')return response(405,{erreur:'Utilise GET.'});
  let query;try{query=Timeline.validate(event.queryStringParameters||{});}catch(error){return response(400,{erreur:error.message});}
  try{return response(200,await Timeline.read(query));}
  catch{console.error('timeline: lecture impossible');return response(502,{erreur:'Lecture du journal et des bilans impossible. Réessaie.'});}
};
