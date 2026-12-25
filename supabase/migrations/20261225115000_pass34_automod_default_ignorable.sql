-- AutoMod still missed remaining Default_Ignorable_Code_Point fillers.
-- Keep the database normalizer aligned with the client strip list.

CREATE OR REPLACE FUNCTION private.automod_normalize(p_text text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
PARALLEL SAFE
SET search_path TO ''
AS $$
DECLARE
  v text;
  v_out text := '';
  v_cp integer;
  i integer;
  n integer;
BEGIN
  v := lower(normalize(COALESCE(p_text, ''), NFKC));
  n := char_length(v);
  FOR i IN 1..n LOOP
    v_cp := ascii(substr(v, i, 1));
    IF v_cp = 173
       OR v_cp = 847
       OR (v_cp BETWEEN 1536 AND 1541)
       OR v_cp = 1564
       OR v_cp = 1757
       OR v_cp = 1807
       OR (v_cp BETWEEN 6155 AND 6159)
       OR v_cp IN (2192, 2193)
       OR v_cp = 2274
       OR v_cp = 4447
       OR v_cp = 4448
       OR (v_cp BETWEEN 6068 AND 6069)
       OR v_cp = 6158
       OR (v_cp BETWEEN 8203 AND 8207)
       OR (v_cp BETWEEN 8234 AND 8238)
       OR (v_cp BETWEEN 8288 AND 8303)
       OR v_cp = 12644
       OR (v_cp BETWEEN 65024 AND 65039)
       OR v_cp = 65279
       OR v_cp = 65440
       OR (v_cp BETWEEN 65520 AND 65531)
       OR v_cp IN (69821, 69837)
       OR (v_cp BETWEEN 78896 AND 78911)
       OR (v_cp BETWEEN 113824 AND 113827)
       OR (v_cp BETWEEN 119155 AND 119162)
       OR (v_cp BETWEEN 917504 AND 917631)
       OR (v_cp BETWEEN 917760 AND 917999)
    THEN
      CONTINUE;
    END IF;
    v_out := v_out || substr(v, i, 1);
  END LOOP;
  RETURN v_out;
END;
$$;

REVOKE ALL ON FUNCTION private.automod_normalize(text) FROM PUBLIC, anon, authenticated;
