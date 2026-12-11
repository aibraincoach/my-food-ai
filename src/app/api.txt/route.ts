import {referenceText} from '@/lib/agents/reference';
export function GET(){return new Response(referenceText(),{headers:{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'public, max-age=300','Vary':'Accept','X-Content-Type-Options':'nosniff'}});}
