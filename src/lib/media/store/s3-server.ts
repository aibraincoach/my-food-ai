import 'server-only';
import {abortSignals} from '@/lib/cancellation';
import {S3Client, HeadBucketCommand, HeadObjectCommand, GetObjectCommand, PutObjectCommand, CopyObjectCommand, DeleteObjectsCommand, ListObjectsV2Command, type S3ClientConfig} from '@aws-sdk/client-s3';
import {getSignedUrl} from '@aws-sdk/s3-request-presigner';
import {MediaFailure, mediaPathAllowed, validMediaCacheControl, validMediaLifetime, MAX_MEDIA_REMOVE_BATCH, type MediaPrincipal, type MediaStore, type MediaResult, type MediaEntry} from './types';
import {mediaTransferDeadlineMs} from '../photo-limits';
import {boundedMediaResponse} from './bounded-response';
import {encodeMediaCursor,decodeMediaCursor} from './cursor';

export type S3MediaStore=MediaStore&{scoped(principal:MediaPrincipal):S3MediaStore;close():void;head(path:string,options?:{signal?:AbortSignal}):Promise<MediaResult<{bytes:number}>>;probe():Promise<MediaResult<{ok:true}>>};

export type S3MediaConfig = {
  mode: 'r2' | 'local'; endpoint: string; bucket: string;
  credentials: {accessKeyId: string; secretAccessKey: string};
};
const DEFAULT_BYTES = 20 * 1024 * 1024;
export {mediaTransferDeadlineMs} from '../photo-limits';
const denied = (): {data:null;error:MediaFailure} => ({data:null,error:new MediaFailure('denied','Media path is outside this principal',{statusCode:'403'})});
const failed = (message:string): {data:null;error:MediaFailure} => ({data:null,error:new MediaFailure('failed',message)});
export function s3MediaFailure(cause: unknown, operation: 'get' | 'put-create' | 'put-overwrite' | 'copy-create' | 'remove' | 'list' | 'sign' = 'get'): MediaFailure {
  const error = cause as {$metadata?:{httpStatusCode?:number}; name?:string; message?:string};
  const status = error?.$metadata?.httpStatusCode;
  const createOnly=operation==='put-create'||operation==='copy-create';
  const kind = error?.name === 'NoSuchBucket' ? 'failed' : error?.name === 'NoSuchKey' || status === 404 ? 'missing'
    : createOnly&&(status===412||(status===409&&error?.name==='ConditionalRequestConflict')) ? 'exists' : 'failed';
  return new MediaFailure(kind, 'S3 media operation failed', {statusCode: status === undefined ? undefined : String(status), cause});
}

// Explicit config only: no environment, metadata credential chain or public
// bucket endpoint. This factory is never imported by the browser adapter.
export function createS3MediaStore(config: S3MediaConfig, principal: MediaPrincipal, transport?: S3ClientConfig['requestHandler']): S3MediaStore {
  config = Object.freeze({...config,credentials:Object.freeze({...config.credentials})});
  const endpoint = new URL(config.endpoint);
  if (endpoint.username || endpoint.password || endpoint.search || endpoint.hash || endpoint.pathname !== '/') throw Error('Invalid S3 endpoint');
  if (config.mode === 'r2') {
    if (endpoint.protocol !== 'https:' || !/^[a-f0-9]{32}(?:\.eu)?\.r2\.cloudflarestorage\.com$/.test(endpoint.hostname)) throw Error('Expected private R2 S3 endpoint');
  } else if (config.mode !== 'local' || !['http:','https:'].includes(endpoint.protocol) || !['127.0.0.1','localhost','[::1]'].includes(endpoint.hostname)) throw Error('Local S3 endpoint must be loopback');
  if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(config.bucket)) throw Error('Invalid media bucket');
  if (!config.credentials.accessKeyId || !config.credentials.secretAccessKey) throw Error('Explicit media credentials are required');
  const checkedPrincipal=(value:MediaPrincipal)=>{
    if(value.kind==='user'&&(!value.userId||/[/\\\0]/.test(value.userId)))throw Error('Invalid media principal');
    return Object.freeze({...value});
  };
  checkedPrincipal(principal);
  const client = new S3Client({region: config.mode === 'r2' ? 'auto' : 'us-east-1', endpoint: endpoint.href, forcePathStyle: true,
    credentials: {...config.credentials}, maxAttempts: 1, followRegionRedirects: false,
    requestChecksumCalculation: 'WHEN_REQUIRED', responseChecksumValidation: 'WHEN_REQUIRED',
    requestHandler: transport ?? {connectionTimeout: 5000, requestTimeout: 120000, throwOnRequestTimeout: true}});
  const deadline = (signal?:AbortSignal, ms=15000) => signal ? abortSignals.any([signal,abortSignals.timeout(ms)]) : abortSignals.timeout(ms);
  function scopeStore(principal:MediaPrincipal,ownsClient:boolean):S3MediaStore {
  const identity=checkedPrincipal(principal),allowed=(...paths:string[])=>paths.every(path=>mediaPathAllowed(identity,path));
  const store:S3MediaStore = {
    principal: identity,
    scoped(next){if(identity.kind!=='service')throw Error('Only a service store may create scoped views');return scopeStore(next,false);},
    close() {if(ownsClient)client.destroy();},
    async probe(){
      if(identity.kind!=='service')return denied();
      try{await client.send(new HeadBucketCommand({Bucket:config.bucket}),{abortSignal:deadline(undefined,5000)});return {data:{ok:true},error:null};}
      catch(error){return {data:null,error:s3MediaFailure(error)};}
    },
    async head(path,options){
      if(!allowed(path))return denied();
      try{
        const result=await client.send(new HeadObjectCommand({Bucket:config.bucket,Key:path}),{abortSignal:deadline(options?.signal,8000)});
        if(!Number.isSafeInteger(result.ContentLength)||result.ContentLength!<0)return failed('Invalid S3 metadata size');
        return {data:{bytes:result.ContentLength!},error:null};
      }catch(error){return {data:null,error:s3MediaFailure(error)};}
    },
    async get(path, {maxBytes,signal}) {
      if (!allowed(path)) return denied();
      if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) return failed('Invalid media byte bound');
      const boundedSignal = deadline(signal,mediaTransferDeadlineMs(maxBytes));
      try {
        const response = await client.send(new GetObjectCommand({Bucket:config.bucket,Key:path}), {abortSignal:boundedSignal});
        if (!response.Body) return failed('S3 media response has no body');
        const headers = new Headers();
        if (response.ContentType) headers.set('content-type',response.ContentType);
        if (response.ContentLength !== undefined) headers.set('content-length',String(response.ContentLength));
        if (response.ContentEncoding) headers.set('content-encoding',response.ContentEncoding);
        if (response.CacheControl) headers.set('cache-control',response.CacheControl);
        if (response.ETag) headers.set('etag',response.ETag);
        return boundedMediaResponse(new Response(response.Body.transformToWebStream(),{status:200,headers}),maxBytes,boundedSignal,false);
      } catch (error) {return {data:null,error:s3MediaFailure(error)};}
    },
    async download(path, options) {
      const result = await store.get(path,{maxBytes:options?.maxBytes??DEFAULT_BYTES,signal:options?.signal??abortSignals.timeout(mediaTransferDeadlineMs(options?.maxBytes??DEFAULT_BYTES))});
      if (result.error) return result;
      try {return {data:await result.data.blob(),error:null};} catch (error) {return {data:null,error:s3MediaFailure(error)};}
    },
    async put(path, body, options) {
      if (!allowed(path)) return denied();
      if (!validMediaCacheControl(options.cacheControl)) return failed('Invalid media cache-control seconds');
      try {
        const bytes = body instanceof Blob ? new Uint8Array(await body.arrayBuffer()) : body instanceof ArrayBuffer ? new Uint8Array(body) : body;
        await client.send(new PutObjectCommand({Bucket:config.bucket,Key:path,Body:bytes,ContentType:options.contentType,
          CacheControl:options.cacheControl === undefined ? undefined : 'max-age='+options.cacheControl,IfNoneMatch:options.upsert?undefined:'*'}),{abortSignal:deadline(undefined,mediaTransferDeadlineMs(bytes.byteLength))});
        return {data:{path},error:null};
      } catch (error) {return {data:null,error:s3MediaFailure(error,options.upsert?'put-overwrite':'put-create')};}
    },
    async copy(source,destination) {
      if (!allowed(source,destination)) return denied();
      // R2's create-only destination condition is an explicit extension. Local
      // S3 tests use conditional PUT, since a stand-in need not implement that header.
      // No production fallback or HEAD-then-copy race is permitted. R2-mode
      // conditional copy remains unproven until checked on a throwaway R2 bucket.
      // Local copy carries content-type only; R2 native copy also preserves
      // cache-control and other object metadata. This is a known parity limit.
      if (config.mode === 'local') {
        const original = await store.get(source,{maxBytes:DEFAULT_BYTES,signal:deadline()});
        if (original.error) return original;
        try {return await store.put(destination,await original.data.arrayBuffer(),{contentType:original.data.headers.get('content-type')??'application/octet-stream',upsert:false});}
        catch (error) {return {data:null,error:s3MediaFailure(error,'copy-create')};}
      }
      try {
        const command = new CopyObjectCommand({Bucket:config.bucket,Key:destination,CopySource:config.bucket+'/'+source.split('/').map(encodeURIComponent).join('/')});
        command.middlewareStack.add(next => args => {
          const request = args.request as {headers:Record<string,string>};
          request.headers['cf-copy-destination-if-none-match']='*';
          return next(args);
        },{step:'build',name:'r2CreateOnlyDestination'});
        await client.send(command,{abortSignal:deadline()});
        return {data:{path:destination},error:null};
      } catch (error) {return {data:null,error:s3MediaFailure(error,'copy-create')};}
    },
    async remove(paths) {
      if (!allowed(...paths)) return denied();
      if (!paths.length) return {data:null,error:null};
      if (paths.length>MAX_MEDIA_REMOVE_BATCH) return failed('Media removal exceeds its batch bound');
      try {
        const result = await client.send(new DeleteObjectsCommand({Bucket:config.bucket,Delete:{Objects:paths.map(Key=>({Key})),Quiet:true}}),{abortSignal:deadline()});
        if (result.Errors?.length) return failed('S3 media removal returned object errors');
        return {data:null,error:null};
      } catch (error) {return {data:null,error:s3MediaFailure(error,'remove')};}
    },
    async signGet(path, expiresIn) {
      if (!allowed(path)) return denied();
      if (!validMediaLifetime(expiresIn)) return failed('Invalid media capability lifetime');
      try {return {data:{signedUrl:await getSignedUrl(client,new GetObjectCommand({Bucket:config.bucket,Key:path}),{expiresIn})},error:null};}
      catch (error) {return {data:null,error:s3MediaFailure(error,'sign')};}
    },
    async signGetMany(paths, expiresIn) {
      if (!validMediaLifetime(expiresIn)) return failed('Invalid media capability lifetime');
      const entries = [];
      for (const path of paths) {
        const result = await store.signGet(path,expiresIn);
        entries.push(result.error?{path,signedUrl:null,error:result.error.message,failureKind:result.error.kind}:{path,signedUrl:result.data.signedUrl,error:null});
      }
      return {data:entries,error:null};
    },
    async signPut(path, options) {
      if (!allowed(path)) return denied();
      const expiresIn=options.expiresIn??7200,contentType=options.contentType??'image/jpeg';
      if (!validMediaLifetime(expiresIn)) return failed('Invalid media capability lifetime');
      try {
        const command=new PutObjectCommand({Bucket:config.bucket,Key:path,ContentType:contentType,IfNoneMatch:options.upsert?undefined:'*'});
        const signedUrl=await getSignedUrl(client,command,{expiresIn,signableHeaders:new Set(['content-type','if-none-match'])});
        const headers:Record<string,string>={'Content-Type':contentType};
        if(!options.upsert)headers['If-None-Match']='*';
        return {data:{signedUrl,token:'',path,headers},error:null};
      } catch(error) {return {data:null,error:s3MediaFailure(error,'sign')};}
    },
    async list(directory, options) {
      if (!allowed(directory+'/_')) return denied();
      if (!Number.isInteger(options.limit)||options.limit<1||options.limit>100) return failed('Invalid media page limit');
      let page=0,token:string|undefined;
      if(options.cursor){
        try {
          if(options.cursor.length>8192)return failed('Invalid media cursor');
          const cursor=decodeMediaCursor(options.cursor);
          if(cursor.bucket!==config.bucket||cursor.directory!==directory||cursor.limit!==options.limit||!Number.isInteger(cursor.page)||Number(cursor.page)<1||typeof cursor.token!=='string'||!cursor.token)return failed('Invalid media cursor');
          page=Number(cursor.page);token=cursor.token;
        }catch{return failed('Invalid media cursor');}
      }
      if(page>=100)return failed('Media listing exceeded its page bound');
      try {
        const result=await client.send(new ListObjectsV2Command({Bucket:config.bucket,Prefix:directory+'/',Delimiter:'/',MaxKeys:options.limit,ContinuationToken:token}),{abortSignal:deadline()});
        const entries:MediaEntry[]=[];
        for(const [values,folder]of [[result.Contents??[],false],[result.CommonPrefixes??[],true]] as const){
          for(const item of values){
            const key='Key'in item?item.Key:'Prefix'in item?item.Prefix:undefined;
            if(!key||!key.startsWith(directory+'/'))return failed('Invalid S3 listing entry');
            const relative=key.slice(directory.length+1);
            const name=folder?relative.replace(/\/$/,''):relative;
            // Folder marker objects (empty relative name) fail visibly. They
            // must be classified by inventory rather than silently discarded.
            if(name.includes('/')||!allowed(directory+'/'+name))return failed('Invalid S3 listing entry');
            entries.push({name,directory:folder});
          }
        }
        entries.sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0);
        if(entries.length>options.limit)return failed('S3 listing exceeded its page limit');
        if(result.IsTruncated&&!result.NextContinuationToken)return failed('S3 listing omitted its continuation');
        const nextCursor=result.IsTruncated?encodeMediaCursor({bucket:config.bucket,directory,limit:options.limit,page:page+1,token:result.NextContinuationToken}):null;
        return {data:{entries,nextCursor},error:null};
      }catch(error){return {data:null,error:s3MediaFailure(error,'list')};}
    },
  };
  return store;
  }
  return scopeStore(principal,true);
}
