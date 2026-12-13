export function GET(request:Request){return new Response(null,{status:308,headers:{Location:new URL('/api.txt',request.url).href,'Cache-Control':'public, max-age=300'}});}
