import {useTranslations} from 'next-intl';
/** Round10/453: instructions stay on the existing dark sheet, never the image. */
export default function BarcodePrompt({cameraUnavailable,idle,disabled,onChooseLibrary}:{cameraUnavailable:boolean;idle:boolean;disabled:boolean;onChooseLibrary:()=>void}){
 const t=useTranslations('capture');
 if(cameraUnavailable)return <><p className="text-body">{t('camera_unavailable')}</p><p role="status" className="text-detail text-faint">{t('the_camera_could_not_be_opened_choose')}</p><button type="button" disabled={disabled} onClick={onChooseLibrary} className="mt-sheet-top min-h-tap text-detail underline">{t('choose_from_library')}</button></>;
 return idle?<><p className="text-body">{t('looking_for_a_barcode')}</p><p className="text-detail text-faint">{t('point_at_the_barcode_it_reads_on')}</p></>:null;
}
