#!/bin/bash

. "${DOCKER_PACKAGING_PATH}/appimage_config"

backend="${DOCKER_PACKAGING_PATH}/CARTA/bin/carta_backend"
lib_dir="${DOCKER_PACKAGING_PATH}/CARTA/lib"
mkdir -p "$(dirname "$backend")" "$lib_dir" || exit 1
cp "${DOCKER_PACKAGING_PATH}/carta-backend/build/carta_backend" "$backend" || exit 1
patchelf --set-rpath '$ORIGIN/../lib' "$backend" || exit 1

# Copy the installed library under the SONAME requested by the backend.
needed_libraries=$(patchelf --print-needed "$backend") || exit 1
while IFS= read -r library; do
    [[ "$library" == libcarta-zarr.so* ]] || continue
    if [ -f "/opt/carta-zarr/lib64/$library" ]; then
        source_library="/opt/carta-zarr/lib64/$library"
    elif [ -f "/opt/carta-zarr/lib/$library" ]; then
        source_library="/opt/carta-zarr/lib/$library"
    else
        echo "carta_backend requires $library, but it is missing from /opt/carta-zarr/lib64 and /opt/carta-zarr/lib." >&2
        exit 1
    fi
    cp -L "$source_library" "$lib_dir/$library" || exit 1
done <<< "$needed_libraries"
cp /usr/lib64/libaec.so.0 ${DOCKER_PACKAGING_PATH}/CARTA/lib 
cp /usr/lib64/libblas.so.3 ${DOCKER_PACKAGING_PATH}/CARTA/lib 
cp /opt/carta-casacore/lib/libcasa_casa.so.9 ${DOCKER_PACKAGING_PATH}/CARTA/lib 
cp /opt/carta-casacore/lib/libcasa_coordinates.so.9 ${DOCKER_PACKAGING_PATH}/CARTA/lib 
cp /opt/carta-casacore/lib/libcasa_derivedmscal.so.9 ${DOCKER_PACKAGING_PATH}/CARTA/lib 
cp /opt/carta-casacore/lib/libcasa_fits.so.9 ${DOCKER_PACKAGING_PATH}/CARTA/lib 
cp /opt/carta-casacore/lib/libcasa_imageanalysis.so.7 ${DOCKER_PACKAGING_PATH}/CARTA/lib 
cp /opt/carta-casacore/lib/libcasa_images.so.9 ${DOCKER_PACKAGING_PATH}/CARTA/lib 
cp /opt/carta-casacore/lib/libcasa_lattices.so.9 ${DOCKER_PACKAGING_PATH}/CARTA/lib 
cp /opt/carta-casacore/lib/libcasa_meas.so.9 ${DOCKER_PACKAGING_PATH}/CARTA/lib 
cp /opt/carta-casacore/lib/libcasa_measures.so.9 ${DOCKER_PACKAGING_PATH}/CARTA/lib 
cp /opt/carta-casacore/lib/libcasa_mirlib.so.9 ${DOCKER_PACKAGING_PATH}/CARTA/lib 
cp /opt/carta-casacore/lib/libcasa_msfits.so.9 ${DOCKER_PACKAGING_PATH}/CARTA/lib 
cp /opt/carta-casacore/lib/libcasa_ms.so.9 ${DOCKER_PACKAGING_PATH}/CARTA/lib 
cp /opt/carta-casacore/lib/libcasa_scimath.so.9 ${DOCKER_PACKAGING_PATH}/CARTA/lib 
cp /opt/carta-casacore/lib/libcasa_scimath_f.so.9 ${DOCKER_PACKAGING_PATH}/CARTA/lib 
cp /opt/carta-casacore/lib/libcasa_tables.so.9 ${DOCKER_PACKAGING_PATH}/CARTA/lib 
cp /opt/cfitsio/lib/libcfitsio.so.10 ${DOCKER_PACKAGING_PATH}/CARTA/lib 
cp /usr/lib64/libgfortran.so.5 ${DOCKER_PACKAGING_PATH}/CARTA/lib 
cp /usr/lib64/libgomp.so.1 ${DOCKER_PACKAGING_PATH}/CARTA/lib 
cp /usr/lib64/libfftw3.so.3 ${DOCKER_PACKAGING_PATH}/CARTA/lib 
cp /usr/lib64/libfftw3_threads.so.3 ${DOCKER_PACKAGING_PATH}/CARTA/lib 
cp /usr/lib64/libfftw3f_threads.so.3 ${DOCKER_PACKAGING_PATH}/CARTA/lib 
cp /usr/lib64/libfftw3f.so.3 ${DOCKER_PACKAGING_PATH}/CARTA/lib 
cp /usr/lib64/libgsl.so.23 ${DOCKER_PACKAGING_PATH}/CARTA/lib 
cp /usr/lib64/libgslcblas.so.0 ${DOCKER_PACKAGING_PATH}/CARTA/lib 
cp /usr/lib64/libhdf5.so.103 ${DOCKER_PACKAGING_PATH}/CARTA/lib 
cp /usr/lib64/libhdf5_cpp.so.103 ${DOCKER_PACKAGING_PATH}/CARTA/lib 
cp /usr/lib64/libhdf5_hl.so.100 ${DOCKER_PACKAGING_PATH}/CARTA/lib 
cp /usr/lib64/liblapack.so.3 ${DOCKER_PACKAGING_PATH}/CARTA/lib 
cp /usr/lib64/libncurses.so.6 ${DOCKER_PACKAGING_PATH}/CARTA/lib 
cp /usr/lib64/libprotobuf.so.15 ${DOCKER_PACKAGING_PATH}/CARTA/lib 
cp /usr/lib64/libpugixml.so.1 ${DOCKER_PACKAGING_PATH}/CARTA/lib 
cp /usr/lib64/libreadline.so.7 ${DOCKER_PACKAGING_PATH}/CARTA/lib 
cp /usr/lib64/libsz.so.2 ${DOCKER_PACKAGING_PATH}/CARTA/lib 
cp /usr/lib64/libtinfo.so.6 ${DOCKER_PACKAGING_PATH}/CARTA/lib 
cp /usr/lib64/libwcs.so.7 ${DOCKER_PACKAGING_PATH}/CARTA/lib 
cp /usr/lib64/libzfp.so.0 ${DOCKER_PACKAGING_PATH}/CARTA/lib 
cp /usr/lib64/libzstd.so.1 ${DOCKER_PACKAGING_PATH}/CARTA/lib 
cp /usr/lib64/libre2.so.0 ${DOCKER_PACKAGING_PATH}/CARTA/lib
cp /usr/lib64/libsnappy.so.1 ${DOCKER_PACKAGING_PATH}/CARTA/lib
cp /usr/lib64/libuv.so.1 ${DOCKER_PACKAGING_PATH}/CARTA/lib
cp /usr/lib64/liblz4.so.1 ${DOCKER_PACKAGING_PATH}/CARTA/lib
cp /usr/lib64/liblzma.so.5 ${DOCKER_PACKAGING_PATH}/CARTA/lib
cp /usr/lib64/libbz2.so.1 ${DOCKER_PACKAGING_PATH}/CARTA/lib
cp /usr/lib64/libblosc.so.1 ${DOCKER_PACKAGING_PATH}/CARTA/lib
if [ $(arch) = "x86_64" ]; then cp /usr/lib64/libquadmath.so.0 ${DOCKER_PACKAGING_PATH}/CARTA/lib; fi

# copy some additional files
cp /opt/carta-casacore/bin/casa_data_autoupdate ${DOCKER_PACKAGING_PATH}/CARTA/bin
mkdir -p ${DOCKER_PACKAGING_PATH}/CARTA/etc
cp -r /usr/local/share/casacore/data ${DOCKER_PACKAGING_PATH}/CARTA/etc
mkdir -p "${DOCKER_PACKAGING_PATH}/CARTA/share/carta/frontend" || exit 1
cp -r "${DOCKER_PACKAGING_PATH}/package/build/." "${DOCKER_PACKAGING_PATH}/CARTA/share/carta/frontend/" || exit 1
mkdir -p ${DOCKER_PACKAGING_PATH}/CARTA/usr/share/icons/hicolor/256x256/apps
mkdir -p ${DOCKER_PACKAGING_PATH}/CARTA/usr/share/icons/hicolor/128x128/apps
cp -r ${DOCKER_PACKAGING_PATH}/carta-backend/static/icons/256x256/cartaviewer.png ${DOCKER_PACKAGING_PATH}/CARTA/usr/share/icons/hicolor/256x256/apps/
cp -r ${DOCKER_PACKAGING_PATH}/carta-backend/static/icons/128x128/cartaviewer.png ${DOCKER_PACKAGING_PATH}/CARTA/usr/share/icons/hicolor/128x128/apps/
mkdir -p ${DOCKER_PACKAGING_PATH}/CARTA/usr/share/metainfo
