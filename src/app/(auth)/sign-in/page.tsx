import {redirect} from 'next/navigation';

type Props={searchParams:Promise<{error?:string}>};
export default async function SignInPage({searchParams}:Props){
  const {error}=await searchParams;
  redirect(error===undefined?'/welcome':`/welcome?error=${encodeURIComponent(error)}`);
}
