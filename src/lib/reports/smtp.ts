import {connect as tcpConnect} from 'node:net';
import {connect as tlsConnect,type TLSSocket} from 'node:tls';
import type {Socket} from 'node:net';
import type {SmtpTransport} from './mail';
import {deliveryAfterFailure} from './contract';
// Finite plaintext SMTP message over verified TLS. No logging of server replies,
// credentials or addresses. This is NOT provider idempotency or inbox proof.
export const smtpTransport:SmtpTransport=async(config,mail,markHandoff)=>{
 let socket:Socket|TLSSocket|undefined;let handedOff=false;
 const deadline=Date.now()+8000;
 const wait=<T>(operation:Promise<T>):Promise<T>=>new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>{socket?.destroy();reject(new Error('SMTP deadline'));},Math.max(1,deadline-Date.now()));
  operation.then(v=>{clearTimeout(timer);resolve(v);},e=>{clearTimeout(timer);reject(e);});
 });
 let buffer='';let pending:{resolve:(code:number)=>void;reject:(e:Error)=>void}|null=null;
 const onData=(chunk:Buffer)=>{
  buffer+=chunk.toString('utf8');if(buffer.length>16384){pending?.reject(new Error('SMTP reply bound'));socket?.destroy();return;}
  let newline:number;
  while((newline=buffer.indexOf('\n'))>=0){const line=buffer.slice(0,newline+1);buffer=buffer.slice(newline+1);
   if(/^\d{3} /.test(line)){const p=pending;pending=null;p?.resolve(Number(line.slice(0,3)));}
  }
 };
 const onError=()=>{const p=pending;pending=null;p?.reject(new Error('SMTP connection'));};
 const attach=()=>{socket!.on('data',onData);socket!.on('error',onError);socket!.on('close',onError);};
 const reply=()=>wait(new Promise<number>((resolve,reject)=>{pending={resolve,reject};}));
 const command=async(line:string,expected:number[])=>{
  const response=reply();void response.catch(()=>{});socket!.write(line+'\r\n');const code=await response;
  if(!expected.includes(code))throw new Error('SMTP rejected');return code;
 };
 try{
  if(/[\r\n]/.test(mail.subject+mail.messageId))return 'definitely_not_accepted';
  socket=config.secure?tlsConnect({host:config.host,port:config.port,servername:config.host,rejectUnauthorized:true}):tcpConnect({host:config.host,port:config.port});
  attach();if(await reply()!==220)throw new Error('SMTP greeting');
  await command('EHLO reports.invalid',[250]);
  if(!config.secure){
   await command('STARTTLS',[220]);
   socket.removeListener('data',onData);socket.removeListener('error',onError);socket.removeListener('close',onError);
   // No plaintext SMTP parser state crosses the TLS boundary.
   buffer='';pending=null;
   const secured=tlsConnect({socket,servername:config.host,rejectUnauthorized:true});socket=secured;attach();
   await wait(new Promise<void>((resolve,reject)=>{secured.once('secureConnect',resolve);secured.once('error',reject);}));
   await command('EHLO reports.invalid',[250]);
  }
  await command('AUTH PLAIN '+Buffer.from(`\0${config.user}\0${config.password}`).toString('base64'),[235]);
  await command(`MAIL FROM:<${config.from}>`,[250]);await command(`RCPT TO:<${config.to}>`,[250,251]);await command('DATA',[354]);
  const encoded=Buffer.from(mail.text,'utf8').toString('base64').match(/.{1,76}/g)?.join('\r\n')??'';
  const content=[`Date: ${new Date().toUTCString()}`,`From: ${config.from}`,`To: ${config.to}`,`Subject: ${mail.subject}`,`Message-ID: ${mail.messageId}`,'MIME-Version: 1.0','Content-Type: text/plain; charset=UTF-8','Content-Transfer-Encoding: base64','',encoded].join('\r\n').replace(/\r?\n/g,'\r\n').replace(/^\./gm,'..');
  const response=reply();void response.catch(()=>{});
  // Once handing the final DATA bytes to the socket, a lost reply is ambiguous.
  handedOff=true;markHandoff();socket.write(content+'\r\n.\r\n');
  const code=await response;
  return code===250?'accepted':code>=400&&code<=599?'definitely_not_accepted':'delivery_unknown';
 }catch{return deliveryAfterFailure(handedOff);}finally{socket?.destroy();}
};
