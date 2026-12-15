# #1767 Follow controls name the person

Discover Meals and People, the Follow People screen, and public profiles use the shared social.followName messages. The visible action labels remain the same. Profile request status reports the same handle in screen-reader text.

| Key | English | Japanese draft, pending native language review |
| --- | --- | --- |
| social.followName.follow | Follow @{handle} | @{handle}をフォローする |
| social.followName.requested | Requested @{handle} | @{handle}にリクエスト済み |
| social.followName.following | Following @{handle} | @{handle}をフォロー中 |
| social.followName.join | Join to follow @{handle} | 登録してフォローする（@{handle}） |

The continuation patch in #1775 uses these same keys. Carry that integration when the Home continuation ships in #1730.
