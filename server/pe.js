// 极简 PE（Windows .exe）解析：只读资源段里的图标和版本信息，不依赖第三方库。
// 全部按偏移读取，不把整个安装包读进内存。

const fs = require('fs');

const readAt = (fd, offset, length) => {
    if (offset < 0 || length <= 0) return Buffer.alloc(0);
    const buffer = Buffer.alloc(length);
    const read = fs.readSync(fd, buffer, 0, length, offset);
    return read === length ? buffer : buffer.subarray(0, read);
};

const openPe = (filePath) => {
    const fd = fs.openSync(filePath, 'r');
    try {
        const dos = readAt(fd, 0, 64);
        if (dos.length < 64 || dos.readUInt16LE(0) !== 0x5a4d) throw new Error('不是 MZ 文件');
        const peOffset = dos.readUInt32LE(0x3c);
        const header = readAt(fd, peOffset, 24);
        if (header.length < 24 || header.readUInt32LE(0) !== 0x00004550) throw new Error('不是 PE 文件');

        const numberOfSections = header.readUInt16LE(6);
        const sizeOfOptionalHeader = header.readUInt16LE(20);
        const optional = readAt(fd, peOffset + 24, sizeOfOptionalHeader);
        const magic = optional.readUInt16LE(0);
        // 数据目录从可选头 96(PE32) / 112(PE32+) 字节处开始，资源目录是第 3 项
        const dataDirectory = magic === 0x20b ? 112 : 96;
        const resourceRva = optional.readUInt32LE(dataDirectory + 16);
        const resourceSize = optional.readUInt32LE(dataDirectory + 20);

        const sections = [];
        const table = readAt(fd, peOffset + 24 + sizeOfOptionalHeader, numberOfSections * 40);
        for (let i = 0; i < numberOfSections; i++) {
            const base = i * 40;
            sections.push({
                virtualSize: table.readUInt32LE(base + 8),
                virtualAddress: table.readUInt32LE(base + 12),
                sizeOfRawData: table.readUInt32LE(base + 16),
                pointerToRawData: table.readUInt32LE(base + 20),
            });
        }
        return { fd, sections, resourceRva, resourceSize };
    } catch (err) {
        fs.closeSync(fd);
        throw err;
    }
};

const rvaToOffset = (pe, rva) => {
    for (const section of pe.sections) {
        const size = Math.max(section.virtualSize, section.sizeOfRawData);
        if (rva >= section.virtualAddress && rva < section.virtualAddress + size) {
            return section.pointerToRawData + (rva - section.virtualAddress);
        }
    }
    return -1;
};

const readDirectory = (pe, dirRva) => {
    const offset = rvaToOffset(pe, dirRva);
    if (offset < 0) return [];
    const header = readAt(pe.fd, offset, 16);
    if (header.length < 16) return [];
    const named = header.readUInt16LE(12);
    const idEntries = header.readUInt16LE(14);
    const total = named + idEntries;
    const body = readAt(pe.fd, offset + 16, total * 8);
    const entries = [];
    for (let i = 0; i < total && body.length >= (i + 1) * 8; i++) {
        const id = body.readUInt32LE(i * 8);
        const dataOffset = body.readUInt32LE(i * 8 + 4);
        entries.push({
            id: id & 0x7fffffff,
            named: (id & 0x80000000) !== 0,
            isDirectory: (dataOffset & 0x80000000) !== 0,
            offset: dataOffset & 0x7fffffff,
        });
    }
    return entries;
};

const readDataEntry = (pe, relativeOffset) => {
    const offset = rvaToOffset(pe, pe.resourceRva + relativeOffset);
    if (offset < 0) return null;
    const entry = readAt(pe.fd, offset, 16);
    if (entry.length < 16) return null;
    return { rva: entry.readUInt32LE(0), size: entry.readUInt32LE(4) };
};

const readResourceData = (pe, dataEntry) => {
    const offset = rvaToOffset(pe, dataEntry.rva);
    if (offset < 0) return Buffer.alloc(0);
    return readAt(pe.fd, offset, dataEntry.size);
};

// 某一资源类型（3=图标，14=图标组，16=版本信息）下按名称 ID 列出数据
const readTypeEntries = (pe, typeId) => {
    const result = [];
    for (const typeEntry of readDirectory(pe, pe.resourceRva)) {
        if (!typeEntry.isDirectory || typeEntry.named || typeEntry.id !== typeId) continue;
        for (const nameEntry of readDirectory(pe, pe.resourceRva + typeEntry.offset)) {
            if (!nameEntry.isDirectory) continue;
            for (const langEntry of readDirectory(pe, pe.resourceRva + nameEntry.offset)) {
                if (langEntry.isDirectory) continue;
                const data = readDataEntry(pe, langEntry.offset);
                if (data) result.push({ id: nameEntry.id, data });
                break;
            }
        }
    }
    return result;
};

// 取体积最大的一张图标，拼成浏览器能直接显示的 .ico
const extractIcon = (pe) => {
    const groups = readTypeEntries(pe, 14);
    if (!groups.length) return null;

    let best = null;
    for (const group of groups) {
        const blob = readResourceData(pe, group.data);
        if (blob.length < 6) continue;
        const count = blob.readUInt16LE(4);
        for (let i = 0; i < count; i++) {
            const base = 6 + i * 14;
            if (blob.length < base + 14) break;
            const candidate = {
                width: blob.readUInt8(base),
                height: blob.readUInt8(base + 1),
                colorCount: blob.readUInt8(base + 2),
                planes: blob.readUInt16LE(base + 4),
                bitCount: blob.readUInt16LE(base + 6),
                bytesInRes: blob.readUInt32LE(base + 8),
                id: blob.readUInt16LE(base + 12),
            };
            if (!best || candidate.bytesInRes > best.bytesInRes) best = candidate;
        }
    }
    if (!best) return null;

    const icon = readTypeEntries(pe, 3).find(entry => entry.id === best.id);
    if (!icon) return null;
    const image = readResourceData(pe, icon.data);
    if (!image.length) return null;

    const header = Buffer.alloc(22);
    header.writeUInt16LE(0, 0);
    header.writeUInt16LE(1, 2);
    header.writeUInt16LE(1, 4);
    header.writeUInt8(best.width, 6);
    header.writeUInt8(best.height, 7);
    header.writeUInt8(best.colorCount, 8);
    header.writeUInt8(0, 9);
    header.writeUInt16LE(best.planes, 10);
    header.writeUInt16LE(best.bitCount, 12);
    header.writeUInt32LE(image.length, 14);
    header.writeUInt32LE(22, 18);
    return Buffer.concat([header, image]);
};

const VERSION_KEYS = ['FileVersion', 'ProductVersion', 'ProductName', 'FileDescription'];

const readVersionStrings = (pe) => {
    const entries = readTypeEntries(pe, 16);
    if (!entries.length) return {};
    const blob = readResourceData(pe, entries[0].data);
    const result = {};
    for (const key of VERSION_KEYS) {
        const needle = Buffer.from(`${key}\0`, 'utf16le');
        const index = blob.indexOf(needle);
        if (index === -1) continue;
        let start = index + needle.length;
        // 值按 4 字节对齐
        start += (4 - (start % 4)) % 4;
        let end = start;
        while (end + 1 < blob.length && !(blob[end] === 0 && blob[end + 1] === 0)) end += 2;
        const value = blob.toString('utf16le', start, end).replace(/\0/g, '').trim();
        if (value && value.length <= 120 && !/[\u0000-\u0008\u000e-\u001f]/.test(value)) result[key] = value;
    }
    return result;
};

// 返回 { icon: Buffer|null, versionName, label, productName }
const parsePeFile = (filePath) => {
    const pe = openPe(filePath);
    try {
        if (!pe.resourceRva || !pe.resourceSize) return { icon: null, versionName: '', label: '' };
        const version = readVersionStrings(pe);
        return {
            icon: extractIcon(pe),
            versionName: version.FileVersion || version.ProductVersion || '',
            label: version.ProductName || version.FileDescription || '',
            productName: version.ProductName || '',
        };
    } finally {
        fs.closeSync(pe.fd);
    }
};

module.exports = { parsePeFile };
