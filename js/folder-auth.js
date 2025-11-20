/**
 * 文件夹授权页面脚本
 * 专门用于Edge浏览器的文件夹授权流程
 */

const selectFolderBtn = document.getElementById('selectFolderBtn');
const statusMessage = document.getElementById('statusMessage');

function showStatus(message, type) {
  statusMessage.textContent = message;
  statusMessage.className = `status-message ${type}`;
  statusMessage.style.display = 'block';
}

function setLoading(loading) {
  if (loading) {
    selectFolderBtn.disabled = true;
    selectFolderBtn.innerHTML = '<span class="loading-spinner"></span>处理中...';
  } else {
    selectFolderBtn.disabled = false;
    selectFolderBtn.innerHTML = '<i class="fas fa-folder-plus"></i> 选择文件夹';
  }
}

// 保存目录句柄到IndexedDB
async function saveDirectoryHandle(handle) {
  return new Promise((resolve, reject) => {
    const dbName = 'FileSyncDB';
    const storeName = 'handles';
    const request = indexedDB.open(dbName, 1);
    
    request.onerror = () => reject(request.error);
    
    request.onupgradeneeded = (event) => {
      const db = event.target.result;
      if (!db.objectStoreNames.contains(storeName)) {
        db.createObjectStore(storeName, { keyPath: 'id' });
      }
    };
    
    request.onsuccess = (event) => {
      const db = event.target.result;
      const transaction = db.transaction([storeName], 'readwrite');
      const store = transaction.objectStore(storeName);
      const handleId = 'mainDirectory';
      
      const putRequest = store.put({ id: handleId, handle: handle });
      
      putRequest.onsuccess = () => {
        db.close();
        resolve(handleId);
      };
      
      putRequest.onerror = () => {
        db.close();
        reject(putRequest.error);
      };
    };
  });
}

// 处理文件夹选择
selectFolderBtn.addEventListener('click', async () => {
  try {
    setLoading(true);
    showStatus('正在打开文件夹选择对话框...', 'info');
    
    // 调用 File System Access API
    const directoryHandle = await window.showDirectoryPicker({
      mode: 'readwrite'
    });
    
    console.log('选择的文件夹:', directoryHandle.name);
    showStatus(`已选择文件夹: ${directoryHandle.name}`, 'info');
    
    // 检查权限
    let permission = await directoryHandle.queryPermission({ mode: 'readwrite' });
    console.log('权限状态:', permission);
    
    if (permission === 'prompt') {
      showStatus('正在请求文件夹访问权限...', 'info');
      permission = await directoryHandle.requestPermission({ mode: 'readwrite' });
    }
    
    if (permission === 'granted') {
      showStatus('正在保存授权信息...', 'info');
      
      // 保存句柄到IndexedDB
      const handleId = await saveDirectoryHandle(directoryHandle);
      console.log('句柄已保存，ID:', handleId);
      
      // 同时保存到chrome.storage
      await chrome.storage.local.set({
        'fileSync_directoryHandleId': handleId,
        'fileSync_directoryName': directoryHandle.name
      });
      
      showStatus('✅ 授权成功！窗口即将关闭...', 'success');
      
      // 向打开此窗口的页面发送成功消息
      if (window.opener) {
        window.opener.postMessage({
          type: 'FOLDER_AUTH_RESULT',
          success: true,
          handleId: handleId,
          folderName: directoryHandle.name
        }, '*');
      }
      
      // 延迟关闭窗口
      setTimeout(() => {
        window.close();
      }, 1500);
    } else {
      throw new Error('权限被拒绝');
    }
  } catch (error) {
    console.error('授权失败:', error);
    setLoading(false);
    
    let errorMessage = '授权失败';
    
    if (error.name === 'AbortError') {
      errorMessage = '您取消了文件夹选择';
    } else if (error.name === 'NotAllowedError') {
      errorMessage = '权限被拒绝，请重试并点击"允许"';
    } else {
      errorMessage = error.message || '未知错误';
    }
    
    showStatus(`❌ ${errorMessage}`, 'error');
    
    // 向打开此窗口的页面发送失败消息
    if (window.opener) {
      window.opener.postMessage({
        type: 'FOLDER_AUTH_RESULT',
        success: false,
        error: errorMessage
      }, '*');
    }
  }
});

// 页面加载完成后的检查
window.addEventListener('DOMContentLoaded', async () => {
  // 检查API支持
  if (!window.showDirectoryPicker) {
    showStatus('❌ 您的浏览器不支持文件系统访问API', 'error');
    selectFolderBtn.disabled = true;
    return;
  }
  
  // 显示之前选择的文件夹提示
  try {
    const result = await chrome.storage.local.get(['fileSync_directoryName']);
    if (result.fileSync_directoryName) {
      const tipDiv = document.createElement('div');
      tipDiv.className = 'bg-yellow-50 border border-yellow-200 rounded-md p-3 text-xs text-yellow-800 mt-3';
      tipDiv.innerHTML = `
        <i class="fas fa-info-circle mr-1"></i>
        <strong>提示：</strong>您之前选择了文件夹 <span class="font-semibold">"${result.fileSync_directoryName}"</span>，
        建议重新选择同一文件夹以继续使用之前的文件。
      `;
      statusMessage.parentNode.insertBefore(tipDiv, statusMessage.nextSibling);
    }
  } catch (error) {
    console.error('加载文件夹信息失败:', error);
  }
});

