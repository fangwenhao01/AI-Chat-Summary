/**
 * Claude AI服务提供商
 */

class ClaudeProvider extends AIProviderBase {
  constructor(apiKey, config = {}) {
    super(apiKey, {
      endpoint: config.endpoint || 'https://api.anthropic.com/v1/messages',
      model: config.model || 'claude-3-haiku-20240307',
      temperature: config.temperature,
      maxTokens: config.maxTokens
    });
    this.name = 'Claude';
    this.apiVersion = '2023-06-01';
    
    // Claude定价(2024年价格,单位:美元/百万token)
    this.pricing = {
      input: 0.25,   // $0.25/M tokens (Haiku)
      output: 1.25   // $1.25/M tokens (Haiku)
    };
    
    // 可用模型列表
    this.availableModels = [
      { value: 'claude-3-haiku-20240307', label: 'Claude 3 Haiku' },
      { value: 'claude-3-sonnet-20240229', label: 'Claude 3 Sonnet' },
      { value: 'claude-3-opus-20240229', label: 'Claude 3 Opus' },
      { value: 'claude-3-5-sonnet-20241022', label: 'Claude 3.5 Sonnet' }
    ];
  }

  /**
   * 调用Claude API
   */
  async call(prompt, options = {}) {
    console.log('---------- Claude API 调用详细日志 ----------');
    console.log('AI-Chat-Summary: 📤 开始调用 Claude API');
    console.log('AI-Chat-Summary:   模型:', options.model || this.model);
    console.log('AI-Chat-Summary:   Temperature:', options.temperature !== undefined ? options.temperature : this.temperature);
    console.log('AI-Chat-Summary:   Max Tokens:', options.max_tokens !== undefined ? options.max_tokens : this.maxTokens);
    console.log('AI-Chat-Summary:   Prompt 长度:', prompt.length, '字符');
    
    try {
      const body = this.buildRequestBody(prompt, options);
      console.log('AI-Chat-Summary: 📝 请求体构建完成');
      console.log('AI-Chat-Summary:   消息数:', body.messages.length);
      
      console.log('AI-Chat-Summary: 🌐 发送 HTTP 请求到:', this.endpoint);
      const response = await this.sendRequestClaude(body, false);
      console.log('AI-Chat-Summary: ✓ HTTP 响应状态:', response.status);
      
      console.log('AI-Chat-Summary: 📥 解析 JSON 响应...');
      const data = await response.json();
      console.log('AI-Chat-Summary: ✓ JSON 解析成功');
      console.log('AI-Chat-Summary:   响应数据结构:', JSON.stringify(data, null, 2));
      
      console.log('AI-Chat-Summary: 🔍 提取响应内容...');
      const result = this.parseResponseClaude(data);
      console.log('AI-Chat-Summary: ✓ 内容提取完成');
      console.log('AI-Chat-Summary:   返回内容长度:', result.length, '字符');
      
      if (result.length === 0) {
        console.warn('AI-Chat-Summary: ⚠️ 警告: AI 返回了空内容！');
        console.warn('AI-Chat-Summary:   请检查以下可能的原因:');
        console.warn('AI-Chat-Summary:   1. API Key 是否有效');
        console.warn('AI-Chat-Summary:   2. 模型是否支持');
        console.warn('AI-Chat-Summary:   3. 请求参数是否正确');
        console.warn('AI-Chat-Summary:   4. 账户是否有余额');
      } else {
        console.log('AI-Chat-Summary:   返回内容预览:', result.substring(0, 200) + '...');
      }
      
      console.log('---------- Claude API 调用结束 ----------');
      return result;
    } catch (error) {
      console.error('---------- Claude API 调用失败 ----------');
      console.error('AI-Chat-Summary: ❌ 错误类型:', error.name);
      console.error('AI-Chat-Summary: ❌ 错误信息:', error.message);
      console.error('AI-Chat-Summary: ❌ 错误堆栈:', error.stack);
      console.log('---------- Claude API 调用结束(失败) ----------');
      throw error;
    }
  }

  /**
   * 流式调用
   */
  async *callStream(prompt, options = {}) {
    try {
      const body = this.buildRequestBody(prompt, options);
      const response = await this.sendRequestClaude(body, true);
      
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          if (line.startsWith('data: ')) {
            const data = line.substring(6);
            const content = this.parseStreamChunkClaude(data);
            if (content) {
              yield content;
            }
          }
        }
      }
    } catch (error) {
      console.error('Claude流式调用失败:', error);
      throw error;
    }
  }

  /**
   * 发送Claude请求(特殊请求头)
   */
  async sendRequestClaude(body, stream = false) {
    if (!this.validateApiKey()) {
      throw new Error('API Key无效');
    }

    const response = await fetch(this.endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': this.apiKey,
        'anthropic-version': this.apiVersion
      },
      body: JSON.stringify({ ...body, stream })
    });

    if (!response.ok) {
      const error = await response.text();
      throw new Error(`API请求失败: ${response.status} - ${error}`);
    }

    return response;
  }

  /**
   * 解析Claude响应
   */
  parseResponseClaude(data) {
    if (data.content && data.content.length > 0) {
      return data.content[0].text || '';
    }
    return '';
  }

  /**
   * 解析Claude流式响应
   */
  parseStreamChunkClaude(chunk) {
    try {
      const data = JSON.parse(chunk);
      if (data.type === 'content_block_delta' && data.delta?.text) {
        return data.delta.text;
      }
    } catch (error) {
      return '';
    }
    return '';
  }

  /**
   * 估算成本(美元)
   */
  estimateCost(inputTokens, outputTokens) {
    const inputCost = (inputTokens / 1000000) * this.pricing.input;
    const outputCost = (outputTokens / 1000000) * this.pricing.output;
    return inputCost + outputCost;
  }

  /**
   * 构建请求体(Claude格式)
   */
  buildRequestBody(prompt, options = {}) {
    return {
      model: options.model || this.model,
      max_tokens: options.max_tokens !== undefined ? options.max_tokens : this.maxTokens,
      messages: [
        {
          role: 'user',
          content: prompt
        }
      ],
      system: 'You are a professional assistant good at summarizing and organizing conversation records. Please provide concise and professional summaries.',
      temperature: options.temperature !== undefined ? options.temperature : this.temperature
    };
  }

  /**
   * 测试连接 (Claude 特定实现)
   */
  async testConnection() {
    if (!this.validateApiKey()) {
      return { success: false, message: 'API Key无效或为空' };
    }

    try {
      const testPrompt = 'Hello';
      const body = this.buildRequestBody(testPrompt, { max_tokens: 10 });
      const response = await this.sendRequestClaude(body, false);
      const data = await response.json();
      
      const content = this.parseResponseClaude(data);
      if (content || content === '') {
        return { 
          success: true, 
          message: '连接成功',
          model: this.model 
        };
      } else {
        return { success: false, message: '响应格式异常' };
      }
    } catch (error) {
      return { 
        success: false, 
        message: error.message || '连接失败' 
      };
    }
  }
}

// 导出
if (typeof window !== 'undefined') {
  window.ClaudeProvider = ClaudeProvider;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = ClaudeProvider;
}

