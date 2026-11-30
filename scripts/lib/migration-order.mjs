// 0089 repairs the applied writers before the pending writer replacements run.
// This is the disposable-stack replay order, not an automatic production apply.
export function migrationOrder(files){
 const sorted=files.filter(name=>name.endsWith('.sql')).sort();
 const repair=sorted.findIndex(name=>name.startsWith('0089_'));
 if(repair<0)return sorted;
 const [file]=sorted.splice(repair,1);
 const pending=sorted.findIndex(name=>/^008[1-7]_/.test(name));
 sorted.splice(pending<0?sorted.length:pending,0,file);
 return sorted;
}
