import Document,{Html,Head,Main,NextScript} from 'next/document';
import {isLocale} from '@/i18n/locales';
export default class StatusDocument extends Document{
  render(){
    const locale=this.props.__NEXT_DATA__.props.pageProps?.locale;
    return <Html lang={isLocale(locale)?locale:'en'} className="h-full antialiased"><Head/><body className="flex min-h-dvh flex-col"><Main/><NextScript/></body></Html>;
  }
}
