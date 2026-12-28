-- Read a company's settings with one remote database call. SECURITY INVOKER keeps RLS active.
CREATE FUNCTION read_company_settings(tenant_id integer)
RETURNS TABLE(setting_key text, setting_value text)
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
BEGIN
  PERFORM set_config('app.company_id', tenant_id::text, true);
  RETURN QUERY SELECT s.key, s.value FROM "SystemSetting" s WHERE s.company_id = tenant_id;
END $$;
