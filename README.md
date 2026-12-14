# NBT Inspector

Editor web de `level.dat` para **Minecraft Java Edition** y **Bedrock Edition**.
Lee, muestra en árbol y permite editar el NBT binario directamente en el navegador — sin subir el archivo a ningún servidor.


## Qué hace

- Detecta automáticamente si el archivo es Java (NBT comprimido con gzip, big-endian) o Bedrock (NBT little-endian con cabecera de versión).
- Árbol expandible/colapsable de todos los tags NBT, coloreados por tipo.
- Edición de valores numéricos, strings, arrays (byte/int/long) y renombrado de tags.
- Añadir o eliminar tags dentro de compounds y listas.
- Búsqueda por nombre de tag.
- Exporta un `level.dat` nuevo, reconstruyendo el binario exacto (gzip para Java, cabecera de longitud para Bedrock).

Todo el procesamiento ocurre 100% en el navegador (JavaScript puro, sin dependencias ni backend).
