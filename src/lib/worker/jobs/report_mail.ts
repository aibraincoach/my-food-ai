import {createReportMailJob} from '../report-mail-core';
import {reportMailConfig} from '@/lib/reports/mail';
import {smtpTransport} from '@/lib/reports/smtp';
import {SITE_URL} from '@/lib/brand';
// Deliberately unbound until deployment/auth custodian verifies the selected
// seven field names map to the SAME Auth sender. Never activate from presence.
const SAME_AUTH_SENDER_VERIFIED=false;
export default createReportMailJob(()=>reportMailConfig(process.env,SAME_AUTH_SENDER_VERIFIED),smtpTransport,SITE_URL);
