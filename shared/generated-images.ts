import { slugify } from './pizzorto-scraper';

/**
 * Fallback photorealistic product images generated directly from each dish's
 * official description when pizzorto.it does not supply a photo.
 * Official supplier photos from pizzorto.it/Crasto always take precedence.
 */
export const GENERATED_PRODUCT_IMAGES: Record<string, string> = {
  // Local Point Cesate breads
  'local__pane-alle-noci': '/src/assets/images/pane_noci_1794840269027.jpg',
  'local__pane-ai-semi-di-sesamo': '/src/assets/images/pane_sesamo_1794840269980.jpg',

  // Cesate breads, panuozzi, panzerotti
  'cesate__pane-cafone': '/src/assets/images/pane_cafone_1794840269541.jpg',
  'cesate__pane-nero-ai-7-cereali': '/src/assets/images/pane_nero_cereali_1794840269997.jpg',
  'cesate__pane-giallo-alla-curcuma': '/src/assets/images/pane_curcuma_1794840270418.jpg',
  'cesate__pane-cafone-integrale': '/src/assets/images/pane_integrale_1794840271549.jpg',
  'cesate__panini-cafoni-ripieni': '/src/assets/images/panini_cafoni_ripieni_1794840272005.jpg',
  'cesate__panuozzo': '/src/assets/images/panuozzo_napoletano_1794840271754.jpg',
  'cesate__panzerotto-pomodoro-e-mozzarella': '/src/assets/images/panzerotto_margherita_1794840271927.jpg',
  'cesate__panzerotto-cotto-e-mozzarella': '/src/assets/images/panzerotto_cotto_1794840272110.jpg',
  'cesate__panzerotto-zia-chiarina': '/src/assets/images/panzerotto_chiarina_1794840272480.jpg',

  // Pasticceria & Dolci
  'cesate__dolci-al-kg': '/src/assets/images/dolci_napoletani_1794840272712.jpg',
  'cesate__torta-di-mele': '/src/assets/images/torta_mele_1794840273176.jpg',
  'arese__torta-di-mele': '/src/assets/images/torta_mele_1794840273176.jpg',
  'cesate__pastiera': '/src/assets/images/pastiera_napoletana_1794840274147.jpg',
  'arese__pastiera-napoletana': '/src/assets/images/pastiera_napoletana_1794840274147.jpg',
  'cesate__caprese': '/src/assets/images/torta_caprese_1794840273661.jpg',
  'cesate__cheesecake': '/src/assets/images/cheesecake_forno_1794840274113.jpg',
  'arese__pizza-tegamino-alla-nutella': '/src/assets/images/pizza_tegamino_nutella_1794840557980.jpg',
  'arese__panzerotto-alla-nutella': '/src/assets/images/panzerotto_nutella_1794840558281.jpg',
  'arese__tiramisu': '/src/assets/images/tiramisu_porzione_1794840559374.jpg',

  // Primi
  'cesate__primo-del-giorno': '/src/assets/images/primo_giorno_1794840274583.jpg',
  'cesate__lasagna-tradizionale-porzione': '/src/assets/images/lasagna_tradizionale_1794840275006.jpg',
  'cesate__lasagna-tradizionale-teglia': '/src/assets/images/lasagna_tradizionale_1794840275006.jpg',
  'cesate__maccheroni-al-ragu-napoletano-porzione': '/src/assets/images/maccheroni_ragu_1794840275550.jpg',
  'cesate__maccheroni-al-ragu-napoletano-teglia': '/src/assets/images/maccheroni_ragu_1794840275550.jpg',
  'cesate__pasta-pasticciatissima-porzione': '/src/assets/images/pasta_pasticciata_1794840275307.jpg',
  'cesate__pasta-pasticciatissima-teglia': '/src/assets/images/pasta_pasticciata_1794840275307.jpg',
  'cesate__pasta-e-patate-porzione': '/src/assets/images/pasta_patate_1794840276355.jpg',
  'cesate__pasta-e-patate-teglia': '/src/assets/images/pasta_patate_1794840276355.jpg',
  'cesate__parmigiana-di-melanzane-porzione': '/src/assets/images/parmigiana_melanzane_1794840276194.jpg',
  'cesate__parmigiana-di-melanzane-teglia': '/src/assets/images/parmigiana_melanzane_1794840276194.jpg',

  // Tegamino & Focacce
  'cesate__tegamino-marinara': '/src/assets/images/tegamino_marinara_1794840277872.jpg',
  'arese__marinara-normale': '/src/assets/images/tegamino_marinara_1794840277872.jpg',
  'arese__marinara-maxi': '/src/assets/images/tegamino_marinara_1794840277872.jpg',
  'cesate__tegamino-margherita': '/src/assets/images/tegamino_margherita_1794840277875.jpg',
  'arese__tegamino-margherita': '/src/assets/images/tegamino_margherita_1794840277875.jpg',
  'cesate__tegamino-pugliese': '/src/assets/images/tegamino_pugliese_1794840277492.jpg',
  'cesate__focaccia-patate-e-rosmarino': '/src/assets/images/focaccia_patate_1794840278475.jpg',
  'cesate__focaccia-olive': '/src/assets/images/focaccia_olive_1794840279091.jpg',
  'cesate__speciale-del-giorno-tegamino': '/src/assets/images/speciale_tegamino_1794840309245.jpg',

  // Secondi
  'cesate__secondo-del-giorno': '/src/assets/images/secondo_giorno_1794840304482.jpg',
  'cesate__polpettone-ripieno': '/src/assets/images/polpettone_ripieno_1794840304348.jpg',
  'cesate__polpo-in-insalata-con-patate': '/src/assets/images/polpo_patate_1794840304595.jpg',
  'cesate__pollo-cotto-a-legna': '/src/assets/images/pollo_legna_1794840305426.jpg',
  'cesate__coscia-di-pollo': '/src/assets/images/coscia_pollo_1794840304794.jpg',
  'cesate__alette-di-pollo': '/src/assets/images/alette_pollo_1794840305637.jpg',
  'cesate__ragu-napoletano': '/src/assets/images/ragu_napoletano_1794840306318.jpg',

  // Sfiziosità & Special Guest
  'cesate__cuoppo-gustoso-di-mare': '/src/assets/images/cuoppo_mare_1794840306694.jpg',
  'arese__quoppo-gustoso-di-mare': '/src/assets/images/cuoppo_mare_1794840306694.jpg',
  'cesate__cuoppo-gustoso-di-terra': '/src/assets/images/cuoppo_terra_1794840306346.jpg',
  'arese__quoppo-gustoso-di-terra': '/src/assets/images/cuoppo_terra_1794840306346.jpg',
  'cesate__baccala-fritto': '/src/assets/images/baccala_fritto_1794840306753.jpg',
  'cesate__montanarelle': '/src/assets/images/montanarelle_fritte_1794840307331.jpg',
  'arese__montanarelle': '/src/assets/images/montanarelle_fritte_1794840307331.jpg',
  'cesate__sgagliozze': '/src/assets/images/sgagliozze_fritte_1794840307618.jpg',
  'arese__scagliozze': '/src/assets/images/sgagliozze_fritte_1794840307618.jpg',
  'cesate__zeppole-di-mare': '/src/assets/images/zeppole_mare_1794840307859.jpg',
  'arese__zeppole-di-mare': '/src/assets/images/zeppole_mare_1794840307859.jpg',
  'cesate__zeppole-di-terra': '/src/assets/images/zeppole_terra_1794840307868.jpg',
  'arese__zeppole-di-terra': '/src/assets/images/zeppole_terra_1794840307868.jpg',
  'cesate__polpette-polpettose-di-carne': '/src/assets/images/polpette_carne_1794840308520.jpg',
  'arese__polpette-polpettose-di-carne': '/src/assets/images/polpette_carne_1794840308520.jpg',
  'cesate__patate-fresche-al-forno-piccola': '/src/assets/images/patate_forno_1794840309222.jpg',
  'cesate__patate-fresche-al-forno-media': '/src/assets/images/patate_forno_1794840309222.jpg',
  'cesate__patate-fresche-al-forno-grande': '/src/assets/images/patate_forno_1794840309222.jpg',
  'cesate__fiori-di-zucca': '/src/assets/images/fiori_zucca_1794840309224.jpg',
  'arese__fiori-di-zucca': '/src/assets/images/fiori_zucca_1794840309224.jpg',
  'cesate__hot-dog': '/src/assets/images/hot_dog_bun_1794840309342.jpg',
  'arese__bocconcini-di-bufala-impanati-e-fritti': '/src/assets/images/bocconcini_bufala_fritti_1794840559654.jpg',
  'arese__burrata-fritta-pepe-e-pistacchio': '/src/assets/images/burrata_fritta_pistacchio_1794840560015.jpg',
  'arese__panino-porquozzo': '/src/assets/images/panino_porquozzo_1794840560655.jpg',

  // Bibite & Bevande
  'cesate__bibite-in-vetro': '/src/assets/images/bibite_vetro_1794840310309.jpg',
  'cesate__acqua': '/src/assets/images/acqua_bottiglia_1794840310700.jpg',
  'arese__acqua': '/src/assets/images/acqua_bottiglia_1794840310700.jpg',
  'cesate__energy-drink': '/src/assets/images/energy_drink_1794840311178.jpg',
  'arese__monster-1-2-litro': '/src/assets/images/energy_drink_1794840311178.jpg',
  'cesate__birre-artigianali': '/src/assets/images/birre_artigianali_1794840312003.jpg',
  'arese__birre-artigianali': '/src/assets/images/birre_artigianali_1794840312003.jpg',
  'cesate__birre-nazionali': '/src/assets/images/birre_nazionali_1794840311522.jpg',
  'arese__birre-nazionali': '/src/assets/images/birre_nazionali_1794840311522.jpg',
  'cesate__vino': '/src/assets/images/vino_bottiglia_1794840311376.jpg',
  'arese__vino-rosso': '/src/assets/images/vino_bottiglia_1794840311376.jpg',
  'arese__vino-bianco': '/src/assets/images/vino_bottiglia_1794840311376.jpg',
  'cesate__spumante': '/src/assets/images/spumante_bottiglia_1794840312681.jpg',
  'arese__spumante': '/src/assets/images/spumante_bottiglia_1794840312681.jpg',
  'arese__coca-cola': '/src/assets/images/coca_cola_bottiglia_1794840561745.jpg',
  'arese__coca-cola-zero': '/src/assets/images/coca_cola_zero_1794840562010.jpg',
  'arese__fanta': '/src/assets/images/fanta_bottiglia_1794840562925.jpg',
  'arese__sprite': '/src/assets/images/sprite_bottiglia_1794840562719.jpg',
  'arese__estathe': '/src/assets/images/estathe_bottiglia_1794840562760.jpg',

  // Pizze Arese (Normale + Maxi)
  'arese__la-pizz-orto-normale': '/src/assets/images/pizza_pizzorto_1794840336211.jpg',
  'arese__la-pizz-orto-maxi': '/src/assets/images/pizza_pizzorto_1794840336211.jpg',
  'arese__parmigianella-normale': '/src/assets/images/pizza_parmigianella_1794840335814.jpg',
  'arese__parmigianella-maxi': '/src/assets/images/pizza_parmigianella_1794840335814.jpg',
  'arese__la-crocchiarella-normale': '/src/assets/images/pizza_crocchiarella_1794840336772.jpg',
  'arese__la-crocchiarella-maxi': '/src/assets/images/pizza_crocchiarella_1794840336772.jpg',
  'arese__provola-salsiccia-e-patate-normale': '/src/assets/images/pizza_provola_salsiccia_1794840337036.jpg',
  'arese__provola-salsiccia-e-patate-maxi': '/src/assets/images/pizza_provola_salsiccia_1794840337036.jpg',
  'arese__diavola-calabrese-normale': '/src/assets/images/pizza_diavola_calabrese_1794840337727.jpg',
  'arese__diavola-calabrese-maxi': '/src/assets/images/pizza_diavola_calabrese_1794840337727.jpg',
  'arese__hindy-normale': '/src/assets/images/pizza_hindy_1794840337720.jpg',
  'arese__hindy-maxi': '/src/assets/images/pizza_hindy_1794840337720.jpg',
  'arese__pizza-princess-normale': '/src/assets/images/pizza_princess_1794840337713.jpg',
  'arese__pizza-princess-maxi': '/src/assets/images/pizza_princess_1794840337713.jpg',
  'arese__pizza-dell-angelo-normale': '/src/assets/images/pizza_angelo_1794840338309.jpg',
  'arese__pizza-dell-angelo-maxi': '/src/assets/images/pizza_angelo_1794840338309.jpg',
  'arese__la-capricciosa-normale': '/src/assets/images/pizza_capricciosa_1794840339240.jpg',
  'arese__la-capricciosa-maxi': '/src/assets/images/pizza_capricciosa_1794840339240.jpg',
  'arese__pizza-paoletta-normale': '/src/assets/images/pizza_paoletta_1794840339127.jpg',
  'arese__pizza-paoletta-maxi': '/src/assets/images/pizza_paoletta_1794840339127.jpg',
  'arese__violetta-normale': '/src/assets/images/pizza_violetta_1794840339143.jpg',
  'arese__violetta-maxi': '/src/assets/images/pizza_violetta_1794840339143.jpg',
  'arese__salumiere-normale': '/src/assets/images/pizza_salumiere_1794840339556.jpg',
  'arese__salumiere-maxi': '/src/assets/images/pizza_salumiere_1794840339556.jpg',
  'arese__bianca-tartufata-normale': '/src/assets/images/pizza_bianca_tartufata_1794840339939.jpg',
  'arese__bianca-tartufata-maxi': '/src/assets/images/pizza_bianca_tartufata_1794840339939.jpg',
  'arese__la-genovesa-normale': '/src/assets/images/pizza_genovesa_1794840340212.jpg',
  'arese__la-genovesa-maxi': '/src/assets/images/pizza_genovesa_1794840340212.jpg',
  'arese__la-tartuforto-normale': '/src/assets/images/pizza_tartuforto_1794840339805.jpg',
  'arese__la-tartuforto-maxi': '/src/assets/images/pizza_tartuforto_1794840339805.jpg',
  'arese__marikuzzzz-normale': '/src/assets/images/pizza_marikuzzzz_1794840341072.jpg',
  'arese__marikuzzzz-maxi': '/src/assets/images/pizza_marikuzzzz_1794840341072.jpg',
  'arese__pizza-torchicata-normale': '/src/assets/images/pizza_torchicata_1794840340457.jpg',
  'arese__pizza-torchicata-maxi': '/src/assets/images/pizza_torchicata_1794840340457.jpg',
  'arese__pizza-oscar-normale': '/src/assets/images/pizza_oscar_1794840340547.jpg',
  'arese__pizza-oscar-maxi': '/src/assets/images/pizza_oscar_1794840340547.jpg',
  'arese__tonno-e-cipolle-normale': '/src/assets/images/pizza_tonno_cipolle_1794840341726.jpg',
  'arese__tonno-e-cipolle-maxi': '/src/assets/images/pizza_tonno_cipolle_1794840341726.jpg',
  'arese__bufalotta-normale': '/src/assets/images/pizza_bufalotta_1794840342699.jpg',
  'arese__bufalotta-maxi': '/src/assets/images/pizza_bufalotta_1794840342699.jpg',
  'arese__maria-siciliana-normale': '/src/assets/images/pizza_maria_siciliana_1794840342927.jpg',
  'arese__maria-siciliana-maxi': '/src/assets/images/pizza_maria_siciliana_1794840342927.jpg',
  'arese__pepi-e-patate-normale': '/src/assets/images/pizza_pepi_patate_1794840342679.jpg',
  'arese__pepi-e-patate-maxi': '/src/assets/images/pizza_pepi_patate_1794840342679.jpg',
  'arese__quattro-stagioni-di-terra-normale': '/src/assets/images/pizza_quattro_stagioni_1794840552800.jpg',
  'arese__quattro-stagioni-di-terra-maxi': '/src/assets/images/pizza_quattro_stagioni_1794840552800.jpg',
  'arese__la-tartu-beef-normale': '/src/assets/images/pizza_tartu_beef_1794840553037.jpg',
  'arese__la-tartu-beef-maxi': '/src/assets/images/pizza_tartu_beef_1794840553037.jpg',
  'arese__la-margot-le-blanc-normale': '/src/assets/images/pizza_margot_blanc_1794840553299.jpg',
  'arese__la-margot-le-blanc-maxi': '/src/assets/images/pizza_margot_blanc_1794840553299.jpg',
  'arese__elia-normale': '/src/assets/images/pizza_elia_1794840553596.jpg',
  'arese__elia-maxi': '/src/assets/images/pizza_elia_1794840553596.jpg',
  'arese__damarisuccia-normale': '/src/assets/images/pizza_damarisuccia_1794840554243.jpg',
  'arese__damarisuccia-maxi': '/src/assets/images/pizza_damarisuccia_1794840554243.jpg',
  'arese__pizza-porquozzzo-normale': '/src/assets/images/pizza_porquozzzo_1794840554944.jpg',
  'arese__pizza-porquozzzo-maxi': '/src/assets/images/pizza_porquozzzo_1794840554944.jpg',
  'arese__i-p-me-tu-p-te-normale': '/src/assets/images/pizza_ipme_tupte_1794840555923.jpg',
  'arese__i-p-me-tu-p-te-maxi': '/src/assets/images/pizza_ipme_tupte_1794840555923.jpg',
  'arese__la-porchetta-perfetta-normale': '/src/assets/images/pizza_porchetta_perfetta_1794840556069.jpg',
  'arese__la-porchetta-perfetta-maxi': '/src/assets/images/pizza_porchetta_perfetta_1794840556069.jpg',
  'arese__napoli-dop-normale': '/src/assets/images/pizza_napoli_dop_1794840555822.jpg',
  'arese__napoli-dop-maxi': '/src/assets/images/pizza_napoli_dop_1794840555822.jpg',

  // Pizze fritte Arese (Piccola + Grande)
  'arese__cicciolina-piccola': '/src/assets/images/pizza_fritta_cicciolina_1794840556710.jpg',
  'arese__cicciolina-grande': '/src/assets/images/pizza_fritta_cicciolina_1794840556710.jpg',
  'arese__la-genovesa-fritta-piccola': '/src/assets/images/pizza_fritta_genovesa_1794840556862.jpg',
  'arese__la-genovesa-fritta-grande': '/src/assets/images/pizza_fritta_genovesa_1794840556862.jpg',
  'arese__zia-chiarina-piccola': '/src/assets/images/pizza_fritta_chiarina_1794840558097.jpg',
  'arese__zia-chiarina-grande': '/src/assets/images/pizza_fritta_chiarina_1794840558097.jpg',
};

const BASE_SLUG_IMAGES: Record<string, string> = {};
for (const [id, img] of Object.entries(GENERATED_PRODUCT_IMAGES)) {
  const withoutPrefix = id.replace(/^(local|cesate|arese|garbagnate|master)__/, '');
  const stripped = withoutPrefix.replace(/-(normale|maxi|porzione|teglia|piccola|grande|media)$/, '');
  if (!BASE_SLUG_IMAGES[withoutPrefix]) BASE_SLUG_IMAGES[withoutPrefix] = img;
  if (!BASE_SLUG_IMAGES[stripped]) BASE_SLUG_IMAGES[stripped] = img;
}

const ALIAS_SLUGS: Record<string, string> = {
  'quoppo-gustoso-di-mare': 'cuoppo-gustoso-di-mare',
  'quoppo-gustoso-di-terra': 'cuoppo-gustoso-di-terra',
  'scagliozze': 'sgagliozze',
  'pastiera-napoletana': 'pastiera',
  'vino-rosso': 'vino',
  'vino-bianco': 'vino',
  'monster-1-2-litro': 'energy-drink',
};

export function getGeneratedProductImage(id: string, name?: string): string | null {
  if (GENERATED_PRODUCT_IMAGES[id]) {
    return GENERATED_PRODUCT_IMAGES[id];
  }

  const rawSlug = id.includes('__') ? id.split('__')[1] : slugify(id);
  if (BASE_SLUG_IMAGES[rawSlug]) return BASE_SLUG_IMAGES[rawSlug];

  const strippedIdSlug = rawSlug.replace(/-(normale|maxi|porzione|teglia|piccola|grande|media)$/, '');
  if (BASE_SLUG_IMAGES[strippedIdSlug]) return BASE_SLUG_IMAGES[strippedIdSlug];

  const aliased = ALIAS_SLUGS[strippedIdSlug] || ALIAS_SLUGS[rawSlug];
  if (aliased && BASE_SLUG_IMAGES[aliased]) return BASE_SLUG_IMAGES[aliased];

  if (name) {
    const cleanName = name
      .replace(/\s*\((Normale|Maxi|Porzione|Teglia|Piccola|Media|Grande|Point Cesate|Point Garbagnate|Point Arese)\)\s*$/i, '')
      .trim();
    const nameSlug = slugify(cleanName);
    if (BASE_SLUG_IMAGES[nameSlug]) return BASE_SLUG_IMAGES[nameSlug];
    const nameAlias = ALIAS_SLUGS[nameSlug];
    if (nameAlias && BASE_SLUG_IMAGES[nameAlias]) return BASE_SLUG_IMAGES[nameAlias];
  }

  return null;
}
