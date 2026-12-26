import {permanentRedirect} from 'next/navigation';
/** #2018: requests are answered in Notifications itself. Addresses already open or saved still lead there. */
export default function FollowRequestsPage(){permanentRedirect('/notifications');}
