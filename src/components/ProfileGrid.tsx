import MealGrid from '@/components/MealGrid';
import type {GridPost} from '@/lib/posts/grid';
export function ProfileGrid({posts}:{posts:GridPost[]}){return <MealGrid posts={posts}/>;}
