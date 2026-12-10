"""Offline source contracts only; no DB/catalog/runtime row-parity claim."""
import importlib.util,pathlib,json,tempfile,unittest
R=pathlib.Path(__file__).resolve().parents[1];spec=importlib.util.spec_from_file_location('writer_source',R/'scripts/lib/nutrition-writer-source.py');m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
class SourceContracts(unittest.TestCase):
 @classmethod
 def setUpClass(cls):cls.sql,cls.contracts=m.build(R);cls.inventory=json.loads((R/'docs/1537-nutrition-writer/INVENTORY.json').read_text())
 def test_all_sixteen_keep_fourteen_exact_expressions_and_every_other_body_byte(self):
  self.assertEqual(len(self.contracts['callers']),16)
  for row in self.inventory['writers']:
   with self.subTest(signature=row['signature']):
    full,offset=m.source_definition(R,row);language=m.re.search(r'\blanguage\s+(\w+)',full[:offset],m.re.I)[1].lower();new,old=m.rewrite(row['body'],language);ts=m.tokens(new);start=next(i for i,t in enumerate(ts)if [x.text for x in ts[i+1:i+5]]==['public','.','store_item_nutrition','(']and t.text in('perform','select'));close=m.closing(ts,start+4)
    expressions=[new[g[0].start:g[-1].end]for g in m.groups(ts[start+5:close])];self.assertEqual(ts[start].text,'perform'if language=='plpgsql'else'select');self.assertEqual(expressions[:14],old['expressions']);self.assertEqual(expressions[14],'true'if old['replace']else'false');self.assertEqual(len(expressions),15)
    self.assertEqual(new[:ts[start].start],row['body'][:old['start']]);end=next(t.end for t in ts[close:]if t.text==';');self.assertEqual(new[end:],row['body'][old['end']:]);self.assertEqual(m.audit_module.direct_inserts(new,0,new),[])
    self.assertEqual(new[ts[close].end:end-1].strip(),old['tail'].strip())
 def test_helper_is_typed_and_preserves_explicit_fresh_or_replace_mode(self):
  helper=self.sql.split('as $shared_writer$\n',1)[1].split('$shared_writer$;',1)[0];self.assertEqual(len(m.TYPES),14);self.assertNotIn('coalesce',helper.lower());self.assertNotIn('nullif',helper.lower());self.assertIn('on conflict',helper.lower());self.assertIn('where p_replace',helper);self.assertIn("errcode='23505'",helper);self.assertNotIn('jsonb_build_object',helper.lower());self.assertIn('security invoker',self.sql);self.assertIn('from public,anon,authenticated,service_role',self.sql)
 def test_generated_source_and_contracts_are_current(self):
  self.assertEqual(self.sql,(R/'docs/1537-nutrition-writer/typed-writer.sql').read_text());self.assertEqual(self.contracts,json.loads((R/'docs/1537-nutrition-writer/REWRITE-CONTRACTS.json').read_text()))
 def test_effective_guard_sees_only_the_shared_insert_with_overlay(self):
  result=m.audit_module.audit(R,[R/'docs/1537-nutrition-writer/typed-writer.sql']);self.assertEqual(result['effectiveDirectInsertSites'],1);self.assertEqual([r['signature']for r in result['writers']],[m.HELPER]);self.assertEqual(result['warnings'],[]);self.assertEqual(len(result['reviewedDynamicDo']),2);m.audit_module.require_single_writer(result,m.HELPER)
 def test_added_direct_or_dynamic_writer_fails_guard_while_quoted_text_does_not(self):
  helper="create function public.shared(p uuid)returns void language plpgsql as $$begin insert into public.item_nutrition(post_item_id)values(p);end$$;"
  extra=[('create function public.quoted(p uuid)returns void language plpgsql as $$begin insert into "public"."item_nutrition"(post_item_id)values(p);end$$;',False),("create function public.other(p uuid)returns void language plpgsql as $$begin insert into public.item_nutrition(post_item_id)values(p);end$$;",False),("create function public.other()returns void language plpgsql as $$begin execute 'insert into public.item_nutrition';end$$;",False),("create function public.other()returns void language plpgsql as $$begin perform 'insert into public.item_nutrition';end$$;",True)]
  for suffix,passes in extra:
   with tempfile.TemporaryDirectory(prefix='mfa-writer-source-')as name:
    p=pathlib.Path(name);(p/'supabase/migrations').mkdir(parents=True);(p/'scripts/lib').mkdir(parents=True);(p/'src').mkdir();(p/'scripts/lib/migration-order.mjs').write_text('// synthetic');(p/'supabase/migrations/0001.sql').write_text(helper+suffix);a=m.audit_module.audit(p)
    if passes:m.audit_module.require_single_writer(a,'public.shared(uuid)')
    else:
     with self.assertRaises(ValueError):m.audit_module.require_single_writer(a,'public.shared(uuid)')
 def test_unreviewed_column_conflict_and_returning_shapes_refuse_generation(self):
  row=self.inventory['writers'][0]['body'];swapped=row.replace('post_item_id,calories','calories,post_item_id',1)
  with self.assertRaises(ValueError):m.insert_contract(swapped)
  row=next(x['body']for x in self.inventory['writers']if m.insert_contract(x['body'])['form']=='values');c=m.insert_contract(row)
  for tail in [' returning post_item_id;',' on conflict do nothing;']:
   changed=row[:c['end']-1]+tail+row[c['end']:]
   with self.assertRaises(ValueError):m.insert_contract(changed)
 def test_merge_insert_is_a_second_writer_but_update_only_and_literal_text_are_not(self):
  shared="create function public.shared(p uuid)returns void language plpgsql as $$begin insert into public.item_nutrition(post_item_id)values(p);end$$;"
  for target in ['public.item_nutrition','"public"."item_nutrition"','only public.item_nutrition']:
   for arm,inserts in [('when not matched then insert(post_item_id)values(s.id)',True),("when matched then update set source_ref='insert'",False)]:
    with self.subTest(target=target,arm=arm),tempfile.TemporaryDirectory(prefix='mfa-merge-writer-')as name:
     root=pathlib.Path(name);(root/'supabase/migrations').mkdir(parents=True);(root/'scripts/lib').mkdir(parents=True);(root/'src').mkdir();(root/'scripts/lib/migration-order.mjs').write_text('// synthetic')
     other='create function public.other(p uuid)returns void language plpgsql as $$begin merge into '+target+' as t using(values(p))as s(id)on t.post_item_id=s.id '+arm+';end$$;'
     (root/'supabase/migrations/0001.sql').write_text(shared+other);result=m.audit_module.audit(root)
     if inserts:
      self.assertEqual(result['effectiveDirectInsertSites'],2)
      with self.assertRaises(ValueError):m.audit_module.require_single_writer(result,'public.shared(uuid)')
     else:m.audit_module.require_single_writer(result,'public.shared(uuid)')
if __name__=='__main__':unittest.main()
