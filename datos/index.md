# Datos abiertos

> 1965 casos documentados de actuaciones policiales irregulares en España, con estado procesal, cuerpo, conducta, territorio y fuentes. Licencia CC BY 4.0.

## Descargas

- [Todos los casos en CSV](https://corrupcionpolicial.com/datos/casos.csv)
- [Todos los casos en JSON](https://corrupcionpolicial.com/datos/casos.json)
- Cortes por cuerpo y por comunidad: https://corrupcionpolicial.com/datos/cuerpo/<cuerpo>.csv y https://corrupcionpolicial.com/datos/ccaa/<comunidad>.csv
- [Versión archivada en Zenodo](https://doi.org/10.5281/zenodo.24573299) (DOI 10.5281/zenodo.24573299, una versión al mes)

## Cómo citar

Corrupción Policial. Casos documentados de actuaciones policiales irregulares en España. corrupcionpolicial.com/datos/. CC BY 4.0. https://doi.org/10.5281/zenodo.24573299. Consultado el 19 de diciembre de 2026.

## Campos

- `slug`: Identificador del caso; la ficha está en /caso/<slug>/
- `title`: Titular
- `date`: Fecha de la noticia
- `fecha_hechos`: Fecha de los hechos si consta (AAAA, AAAA-MM o AAAA-MM-DD)
- `estado`: Estado procesal normalizado
- `cuerpo`: Cuerpo
- `conducta`: Conductas separadas por «|»; la primera es la principal
- `ccaa_slug`: Lugar de los hechos si consta
- `provincia`: Lugar de los hechos si consta
- `municipio`: Lugar de los hechos si consta
- `legal_status`: Valores originales sin normalizar
- `cuerpo_policial`: Valores originales sin normalizar
- `comunidad_autonoma`: Valores originales sin normalizar
- `fuentes_n`: Número de fuentes del caso
- `url`: Ruta de la ficha

Valores de `estado`: `investigado` (Investigado); `procesado` (Procesado / acusado); `condenado_no_firme` (Condenado (no firme)); `condena_firme` (Condena firme); `absuelto` (Absuelto); `archivado` (Archivado); `indultado` (Indultado); `disciplinario` (Expediente disciplinario); `sin_novedades` (Sin novedades conocidas).
Valores de `cuerpo`: `guardia-civil`, `policia-nacional`, `mossos`, `ertzaintza`, `policia-local`, `policia-foral`, `otro`.
Valores de `conducta` (separados por «|», la primera es la principal): `tortura-malos-tratos`, `muerte-custodia-disparos`, `violencia-sexual`, `violencia-genero`, `racismo-perfiles`, `corrupcion-cohecho`, `narcotrafico-crimen`, `falsedad-obstruccion`, `detencion-ilegal`, `abuso-sancionador`, `revelacion-secretos`, `acoso-laboral-interno`, `otros`.

Estas cifras reflejan los casos que hemos podido documentar a partir de fuentes públicas, no la frecuencia real de las conductas. Los cuerpos y territorios con más prensa local aparecen más. No comparamos «tasas de corrupción» entre cuerpos ni regiones: mostramos qué ha pasado en los casos que han llegado a la luz y cuánto han tardado, o no, en resolverse.

---

Página: https://corrupcionpolicial.com/datos/ · Editor: Corrupción Policial · Textos CC BY-SA 4.0, datos CC BY 4.0 · Guía para asistentes de IA: https://corrupcionpolicial.com/llms.txt
